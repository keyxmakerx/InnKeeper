//! ComfyUI. Whoever runs it pastes a workflow and says where the description
//! goes. The picture arrives on a socket, so that it is never a file there.
//!
//! ComfyUI has no sign-in and keeps a list of its jobs with their descriptions.
//! So each job is deleted by its own id, however it ends.

use std::collections::BTreeSet;

use inn_protocol::{
    ModelPurpose, OpenPlace, Picture, PictureSetup, Place, Private, ProviderKind, RelayErrorCode,
    Workflow, WorkflowParts,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::{
    Caller, HttpCall, Method, Service,
    decide::depth,
    models::models_call,
    pictures::{Words, is_picture, size},
};

const MAX_GRAPH_BYTES: usize = 128 * 1024;
const DEEPEST: usize = 32;
/// Sends the picture through the socket. It comes with ComfyUI.
const SENDS: &str = "SaveImageWebsocket";

/// The workflow cut down to what the picture needs, with an output that keeps no
/// file. Whatever else hangs on it, such as nodes that save, is gone.
struct Graph {
    nodes: Map<String, Value>,
    output: String,
}

impl Graph {
    fn read(text: &str) -> Option<Self> {
        if text.len() > MAX_GRAPH_BYTES || depth(text) > DEEPEST {
            return None;
        }
        let mut all: Map<String, Value> = serde_json::from_str(text).ok()?;
        let usable = |node: &Value| node["class_type"].is_string() && node["inputs"].is_object();
        if !all.values().all(usable) {
            return None;
        }
        let output = [SENDS, "SaveImage", "PreviewImage"]
            .iter()
            .find_map(|class| {
                all.iter().find(|(_, node)| {
                    node["class_type"] == *class && link(&node["inputs"]["images"]).is_some()
                })
            })
            .map(|(id, _)| id.clone())?;
        let images = all[&output]["inputs"]["images"].clone();
        let needed = upstream(&all, vec![link(&images)?.to_owned()]);
        // One that is missing, or a picture made from itself.
        if needed.contains(&output) || !needed.iter().all(|id| all.contains_key(id)) {
            return None;
        }
        all.retain(|id, _| needed.contains(id));
        all.insert(
            output.clone(),
            json!({ "class_type": SENDS, "inputs": { "images": images } }),
        );
        Some(Self { nodes: all, output })
    }

    fn at(&self, place: &Place) -> Option<&Value> {
        self.nodes.get(&place.node)?["inputs"].get(&place.input)
    }

    /// As a value, never by pasting: a description can hold anything.
    fn set(&mut self, place: Option<&Place>, value: Value) {
        let slot = place
            .and_then(|place| self.nodes.get_mut(&place.node)?["inputs"].get_mut(&place.input));
        if let Some(slot) = slot {
            *slot = value;
        }
    }

    /// A node in the middle that says it saves something. We cannot look into the
    /// nodes that others wrote, so this catches only honest names.
    fn writes(&self) -> bool {
        self.nodes.iter().any(|(id, node)| {
            let class = node["class_type"].as_str().unwrap_or_default();
            let class = class.to_ascii_lowercase();
            *id != self.output && (class.contains("save") || class.contains("preview"))
        })
    }
}

/// The node a value comes from, if it comes from one.
fn link(value: &Value) -> Option<&str> {
    match value.as_array()?.as_slice() {
        [Value::String(node), Value::Number(_)] => Some(node),
        _ => None,
    }
}

/// These nodes and all that they need.
fn upstream(nodes: &Map<String, Value>, mut waiting: Vec<String>) -> BTreeSet<String> {
    let mut seen = BTreeSet::new();
    while let Some(id) = waiting.pop() {
        if let Some(node) = nodes.get(&id) {
            let inputs = node["inputs"].as_object().into_iter().flatten();
            waiting.extend(
                inputs
                    .filter_map(|(_, value)| link(value))
                    .filter(|next| !seen.contains(*next))
                    .map(str::to_owned),
            );
        }
        seen.insert(id);
    }
    seen
}

/// Reads a pasted workflow. `None` if it is something else, such as the format in
/// which ComfyUI saves its own files, or has no picture at its end.
pub fn read_workflow(text: &str) -> Option<WorkflowParts> {
    let graph = Graph::read(text)?;
    let titles: Value = serde_json::from_str(text).ok()?;
    let (mut texts, mut numbers) = (Vec::new(), Vec::new());
    for (node, input, value) in literals(&graph.nodes) {
        let list = match value {
            Value::String(_) if !is_choice(input) => &mut texts,
            Value::Number(_) => &mut numbers,
            _ => continue,
        };
        let class = &graph.nodes[node]["class_type"];
        let title = titles[node]["_meta"]["title"].as_str().or(class.as_str());
        let now = value
            .as_str()
            .map_or_else(|| value.to_string(), str::to_owned);
        list.push(OpenPlace {
            place: place(node, input),
            label: format!("{}: {input}", title.unwrap_or(node)),
            now: now.chars().take(60).collect(),
        });
    }
    Some(WorkflowParts {
        guess: guess(&graph, text, &texts),
        writes: graph.writes(),
        texts,
        numbers,
    })
}

fn literals(nodes: &Map<String, Value>) -> impl Iterator<Item = (&str, &str, &Value)> {
    nodes.iter().flat_map(|(id, node)| {
        let inputs = node["inputs"].as_object().into_iter().flatten();
        inputs.map(move |(input, value)| (id.as_str(), input.as_str(), value))
    })
}

/// Text that names a file or a way of working, not something to draw.
fn is_choice(input: &str) -> bool {
    input.ends_with("_name")
        || [
            "sampler",
            "scheduler",
            "type",
            "weight_dtype",
            "device",
            "mode",
        ]
        .contains(&input)
}

fn place(node: &str, input: &str) -> Place {
    Place {
        node: node.to_owned(),
        input: input.to_owned(),
    }
}

fn guess(graph: &Graph, text: &str, texts: &[OpenPlace]) -> Option<Workflow> {
    // Where an input with this name leads.
    let behind = |name: &str| {
        let start = literals(&graph.nodes)
            .find_map(|(_, input, value)| (input == name).then(|| link(value)).flatten());
        start.map(|id| upstream(&graph.nodes, vec![id.to_owned()]))
    };
    let text_behind = |name: &str| {
        let nodes = behind(name)?;
        texts.iter().find(|text| nodes.contains(&text.place.node))
    };
    let description = text_behind("positive")
        .or_else(|| text_behind("conditioning"))
        .or(texts.first())?;
    let unwanted = text_behind("negative").filter(|found| *found != description);
    let sizes = |within: &dyn Fn(&str) -> bool| {
        graph.nodes.iter().find(|(id, node)| {
            within(id)
                && node["inputs"]["width"].is_number()
                && node["inputs"]["height"].is_number()
        })
    };
    let latent = behind("latent_image");
    let sized = latent
        .and_then(|nodes| sizes(&|id| nodes.contains(id)))
        .or_else(|| sizes(&|_| true))
        .map(|(id, _)| id);
    let seed = literals(&graph.nodes)
        .find(|(_, input, value)| matches!(*input, "seed" | "noise_seed") && value.is_number());
    Some(Workflow {
        graph: text.to_owned().into(),
        description: description.place.clone(),
        unwanted: unwanted.map(|found| found.place.clone()),
        width: sized.map(|id| place(id, "width")),
        height: sized.map(|id| place(id, "height")),
        seed: seed.map(|(node, input, _)| place(node, input)),
        forget: false,
    })
}

/// Whether the workflow can be read and has every place that is named.
pub(crate) fn workflow_fits(workflow: &Workflow) -> bool {
    let Some(graph) = Graph::read(workflow.graph.expose()) else {
        return false;
    };
    let is = |place: &Place, kind: fn(&Value) -> bool| graph.at(place).is_some_and(kind);
    let numbers = [&workflow.width, &workflow.height, &workflow.seed];
    is(&workflow.description, Value::is_string)
        && workflow
            .unwanted
            .as_ref()
            .is_none_or(|place| is(place, Value::is_string) && *place != workflow.description)
        && numbers
            .into_iter()
            .flatten()
            .all(|place| is(place, Value::is_number))
}

/// See [`WorkflowParts::writes`].
pub fn workflow_writes(setup: &PictureSetup) -> bool {
    let graph = setup.workflow.as_ref();
    graph.is_some_and(|flow| Graph::read(flow.graph.expose()).is_none_or(|graph| graph.writes()))
}

/// Random values for one job. None of them may say who asked.
#[derive(Debug, Clone, Copy)]
pub struct Chance {
    pub job: Uuid,
    /// ComfyUI sends the messages of a job without one to everybody.
    pub client: Uuid,
    /// For when the user has set none. ComfyUI repeats a picture otherwise.
    pub seed: u32,
}

/// What a message on the socket means.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Heard {
    Nothing,
    /// The job has begun.
    Began,
    /// The picture comes next.
    Sending,
    /// The job is over, well or not, and stands in the history.
    Over,
}

/// One picture from ComfyUI. The caller opens [`Self::socket`], then sends
/// [`Self::start`] and passes on what the socket says until the job is over.
/// Without that, [`Self::stop`] comes first. [`Self::forget`] is always the last.
#[derive(Debug)]
pub struct ComfyJob {
    service: Service,
    caller: Caller,
    chance: Chance,
    /// For `start`.
    body: Private<String>,
    output: String,
    forget: bool,
    sending: bool,
}

impl ComfyJob {
    /// `None` without a workflow that fits.
    pub fn new(
        service: &Service,
        setup: &PictureSetup,
        picture: &Picture,
        chance: Chance,
        caller: Caller,
    ) -> Option<Self> {
        let flow = setup.workflow.as_ref()?;
        let ours = service.kind == ProviderKind::Comfyui && service.takes(ModelPurpose::Pictures);
        if !ours || !workflow_fits(flow) {
            return None;
        }
        let mut graph = Graph::read(flow.graph.expose())?;
        let words = Words::of(picture);
        let (width, height) = size(setup.side, words.shape);
        let seed = words.seed.unwrap_or(chance.seed);
        let description = if flow.unwanted.is_some() {
            words.with_fixed()
        } else {
            words.in_one()
        };
        graph.set(Some(&flow.description), description.into());
        graph.set(flow.unwanted.as_ref(), words.all_unwanted().into());
        graph.set(flow.width.as_ref(), width.into());
        graph.set(flow.height.as_ref(), height.into());
        graph.set(flow.seed.as_ref(), seed.into());
        let body = json!({
            "prompt": graph.nodes,
            "prompt_id": chance.job,
            "client_id": chance.client,
        });
        Some(Self {
            service: service.clone(),
            caller,
            chance,
            body: body.to_string().into(),
            output: graph.output,
            forget: flow.forget,
            sending: false,
        })
    }

    /// Where the socket is, to be opened with the steps for that. Its address
    /// begins with `http` and not with `ws`.
    pub fn socket(&self) -> HttpCall {
        HttpCall {
            method: Method::Get,
            url: self
                .service
                .url(&format!("/ws?clientId={}", self.chance.client)),
            headers: self.service.headers(self.caller),
            body: None,
        }
    }

    /// Comes before everything else. Its answer is for [`check_version`].
    pub fn version(&self) -> HttpCall {
        models_call(&self.service, self.caller)
    }

    pub fn start(&self) -> HttpCall {
        self.post("/api/prompt", self.body.clone())
    }

    /// Takes the answer to `start`. `false` if the job got another id than ours.
    /// `stop` and `forget` then name that one, and there is no picture.
    pub fn started(&mut self, answer: &[u8]) -> bool {
        #[derive(Deserialize)]
        struct Started {
            prompt_id: Uuid,
        }
        let Ok(Started { prompt_id }) = serde_json::from_slice(answer) else {
            return false;
        };
        let ours = prompt_id == self.chance.job;
        self.chance.job = prompt_id;
        ours
    }

    /// Takes the job from the waiting list, or stops it if it runs. Without the
    /// id, the second would stop somebody else's.
    pub fn stop(&self) -> Vec<HttpCall> {
        let id = self.chance.job;
        vec![
            self.post("/api/queue", json!({ "delete": [id] }).to_string().into()),
            self.post(
                "/api/interrupt",
                json!({ "prompt_id": id }).to_string().into(),
            ),
        ]
    }

    /// Deletes the job from the history, where it is once it is over.
    pub fn forget(&self) -> Vec<HttpCall> {
        let id = self.chance.job;
        let history = json!({ "delete": [id] }).to_string();
        let mut calls = vec![self.post("/api/history", history.into())];
        if self.forget {
            let memory = json!({ "free_memory": true }).to_string();
            calls.push(self.post("/api/free", memory.into()));
        }
        calls
    }

    /// For later, if nobody saw the job end. By then ComfyUI may work for somebody
    /// else, so its memory is left alone.
    pub fn again(&self) -> Vec<HttpCall> {
        let mut calls = self.stop();
        calls.extend(self.forget().into_iter().take(1));
        calls
    }

    fn post(&self, path: &str, body: Private<String>) -> HttpCall {
        let mut headers = self.service.headers(self.caller);
        headers.push(("content-type", "application/json".to_owned().into()));
        HttpCall {
            method: Method::Post,
            url: self.service.url(path),
            headers,
            body: Some(body),
        }
    }

    /// Takes a text message. Those about an error quote the description, so none
    /// is kept.
    pub fn hear(&mut self, message: &str) -> Heard {
        #[derive(Deserialize)]
        struct Message {
            r#type: String,
            data: About,
        }
        #[derive(Deserialize)]
        struct About {
            prompt_id: Option<Uuid>,
            node: Option<String>,
        }
        let Ok(Message { r#type, data }) = serde_json::from_str(message) else {
            return Heard::Nothing;
        };
        if data.prompt_id != Some(self.chance.job) {
            return Heard::Nothing;
        }
        if r#type != "executing" {
            return Heard::Began;
        }
        self.sending = data.node.as_ref() == Some(&self.output);
        match data.node {
            None => Heard::Over,
            Some(_) if self.sending => Heard::Sending,
            Some(_) => Heard::Began,
        }
    }

    /// Takes a binary message and gives the file in it, if it is the picture.
    /// Previews of unfinished ones look the same, so the time decides.
    pub fn see<'a>(&self, message: &'a [u8]) -> Option<&'a [u8]> {
        const PREVIEW: [u8; 4] = [0, 0, 0, 1];
        let (kind, rest) = message.split_first_chunk()?;
        // The next four are the format, which the file says itself.
        let file = rest.get(4..)?;
        (self.sending && *kind == PREVIEW && is_picture(file)).then_some(file)
    }
}

/// Reads the answer to [`ComfyJob::version`]. Before 0.3.45, ComfyUI makes up its own
/// ids for jobs, so ours deletes nothing. Before 0.3.57 it stops whatever runs, perhaps
/// for somebody else.
pub fn check_version(answer: &[u8]) -> Result<(), RelayErrorCode> {
    let answer: Value = serde_json::from_slice(answer).unwrap_or_default();
    let system = answer["system"].as_object();
    let system = system.ok_or(RelayErrorCode::ServiceFailed)?;
    let version = system.get("comfyui_version").and_then(Value::as_str);
    let mut parts = version.unwrap_or_default().split('.');
    let mut next = || parts.next().and_then(|part| part.parse::<u32>().ok());
    // The last part can hold more than a number, as in "0.4.0rc1".
    let known = next().zip(next()).map(|(a, b)| (a, b, next().unwrap_or(0)));
    if known.is_some_and(|version| version >= (0, 3, 57)) {
        Ok(())
    } else {
        Err(RelayErrorCode::TooOld)
    }
}

#[cfg(test)]
mod tests {
    use inn_protocol::PictureShape;

    use super::*;
    use crate::service::service;

    #[test]
    fn a_version_that_mixes_up_jobs_is_refused() {
        let check =
            |system: Value| check_version(json!({ "system": system }).to_string().as_bytes());
        for good in ["0.3.57", "0.3.60", "0.49.0", "0.4.0rc1", "1.0"] {
            assert_eq!(check(json!({ "comfyui_version": good })), Ok(()), "{good}");
        }
        for old in ["0.3.56", "0.3.40", "0.2.99", "", "new"] {
            let checked = check(json!({ "comfyui_version": old }));
            assert_eq!(checked, Err(RelayErrorCode::TooOld), "{old}");
        }
        assert_eq!(check(json!({ "os": "posix" })), Err(RelayErrorCode::TooOld));
        assert_eq!(check_version(b"<html>"), Err(RelayErrorCode::ServiceFailed));
    }

    /// Stable Diffusion as ComfyUI's own example has it, with a second branch
    /// that saves.
    fn example() -> Value {
        json!({
            "3": { "class_type": "KSampler", "_meta": { "title": "Sampler" }, "inputs": {
                "seed": 5, "steps": 20, "cfg": 7.5, "sampler_name": "euler",
                "scheduler": "normal", "denoise": 1, "model": ["4", 0],
                "positive": ["7", 0], "negative": ["6", 0], "latent_image": ["5", 0],
            } },
            "4": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "m" } },
            "5": { "class_type": "EmptyLatentImage",
                "inputs": { "width": 512, "height": 512, "batch_size": 1 } },
            "6": { "class_type": "CLIPTextEncode", "_meta": { "title": "Bad" },
                "inputs": { "text": "blur", "clip": ["4", 1] } },
            "7": { "class_type": "CLIPTextEncode", "_meta": { "title": "Good" },
                "inputs": { "text": "a cat", "clip": ["4", 1] } },
            "8": { "class_type": "VAEDecode",
                "inputs": { "samples": ["3", 0], "vae": ["4", 2] } },
            "9": { "class_type": "SaveImage",
                "inputs": { "filename_prefix": "x", "images": ["8", 0] } },
            "10": { "class_type": "PreviewImage", "inputs": { "images": ["8", 0] } },
        })
    }

    fn setup(graph: &Value) -> PictureSetup {
        PictureSetup {
            workflow: read_workflow(&graph.to_string()).unwrap().guess,
            ..PictureSetup::default()
        }
    }

    fn picture(description: &str) -> Picture {
        Picture {
            description: description.to_owned().into(),
            unwanted: "cats".to_owned().into(),
            shape: PictureShape::Wide,
            seed: None,
            intimate: false,
        }
    }

    const CHANCE: Chance = Chance {
        job: Uuid::from_u128(1),
        client: Uuid::from_u128(2),
        seed: 99,
    };

    fn job(setup: &PictureSetup, description: &str) -> Option<ComfyJob> {
        let service = Service {
            key: None,
            ..service(ProviderKind::Comfyui, "http://localhost:8188/", "")
        };
        let picture = picture(description);
        ComfyJob::new(&service, setup, &picture, CHANCE, Caller::Server)
    }

    fn body(call: &HttpCall) -> Value {
        serde_json::from_str(call.body.as_ref().unwrap().expose()).unwrap()
    }

    #[test]
    fn places_are_found_and_saving_is_cut_off() {
        let parts = read_workflow(&example().to_string()).unwrap();
        let labels: Vec<_> = parts.texts.iter().map(|text| text.label.as_str()).collect();
        assert_eq!(labels, ["Bad: text", "Good: text"]);
        assert_eq!(parts.texts[1].now, "a cat");
        assert!(!parts.writes);
        let flow = parts.guess.unwrap();
        assert_eq!(flow.description, place("7", "text"));
        assert_eq!(flow.unwanted, Some(place("6", "text")));
        assert_eq!(flow.width, Some(place("5", "width")));
        assert_eq!(flow.seed, Some(place("3", "seed")));

        let job = job(&setup(&example()), "A lamp").unwrap();
        let sent = body(&job.start());
        let nodes = &sent["prompt"];
        assert_eq!(nodes.as_object().unwrap().len(), 7);
        assert_eq!(
            nodes["9"],
            json!({ "class_type": SENDS, "inputs": { "images": ["8", 0] } })
        );
        assert_eq!(
            nodes["7"]["inputs"]["text"],
            "A lamp\nAnyone shown is an adult and wears clothes. Nothing intimate is shown."
        );
        assert_eq!(
            nodes["6"]["inputs"]["text"],
            "cats\nchild, teenager, nudity, intimate"
        );
        assert_eq!(nodes["5"]["inputs"]["width"], 1216);
        assert_eq!(nodes["3"]["inputs"]["seed"], 99);
        assert_eq!(sent["prompt_id"], CHANCE.job.to_string());
        assert_eq!(sent["client_id"], CHANCE.client.to_string());
    }

    #[test]
    fn newer_workflows_are_guessed_too() {
        // Flux: one text, a guider, and the noise in a node of its own.
        let graph = json!({
            "1": { "class_type": "CLIPTextEncode", "inputs": { "text": "a cat" } },
            "2": { "class_type": "BasicGuider", "inputs": { "conditioning": ["1", 0] } },
            "3": { "class_type": "RandomNoise", "inputs": { "noise_seed": 1 } },
            "4": { "class_type": "SamplerCustomAdvanced",
                "inputs": { "guider": ["2", 0], "noise": ["3", 0] } },
            "5": { "class_type": "VAEDecode", "inputs": { "samples": ["4", 0] } },
            "6": { "class_type": SENDS, "inputs": { "images": ["5", 0] } },
        });
        let setup = setup(&graph);
        let flow = setup.workflow.as_ref().unwrap();
        assert_eq!(flow.description, place("1", "text"));
        assert_eq!((&flow.unwanted, &flow.width), (&None, &None));
        assert_eq!(flow.seed, Some(place("3", "noise_seed")));
        let sent = body(&job(&setup, "A lamp").unwrap().start());
        let text = sent["prompt"]["1"]["inputs"]["text"].as_str().unwrap();
        assert!(text.starts_with("A lamp\nNot in the picture: cats\nAnyone"));
    }

    #[test]
    fn a_description_stays_a_value() {
        for text in ["\"},\"9\":{", "<sd>{}</sd>", "\\", "{\"a\":[\"4\",0]}"] {
            let sent = body(&job(&setup(&example()), text).unwrap().start());
            let nodes = sent["prompt"].as_object().unwrap();
            assert_eq!(nodes.len(), 7);
            let text = nodes["7"]["inputs"]["text"].as_str().unwrap();
            assert!(text.ends_with("Nothing intimate is shown."));
            assert!(!text.contains(['<', '>', '[']));
        }
    }

    #[test]
    fn whatever_is_no_workflow_is_noticed() {
        let mut lost = example();
        lost["8"]["inputs"]["samples"] = json!(["77", 0]);
        let mut circle = example();
        circle["8"]["inputs"]["samples"] = json!(["9", 0]);
        let mut blind = example();
        blind.as_object_mut().unwrap().remove("9");
        blind.as_object_mut().unwrap().remove("10");
        let deep = "[".repeat(100_000);
        for text in [
            "",
            "[]",
            "{}",
            &deep,
            r#"{"nodes":[],"links":[]}"#,
            &lost.to_string(),
            &circle.to_string(),
            &blind.to_string(),
        ] {
            assert_eq!(read_workflow(text), None, "{}", text.len());
        }

        let mut writer = example();
        writer["11"] = json!({ "class_type": "Image Save", "inputs": { "images": ["8", 0] } });
        assert!(!workflow_writes(&setup(&writer)));
        writer["9"]["inputs"]["images"] = json!(["11", 0]);
        assert!(workflow_writes(&setup(&writer)));

        let good = setup(&example());
        let changed = |change: fn(&mut Workflow)| {
            let mut setup = good.clone();
            change(setup.workflow.as_mut().unwrap());
            job(&setup, "A lamp").is_none()
        };
        assert!(changed(|flow| flow.description = place("3", "seed")));
        assert!(changed(
            |flow| flow.description = place("9", "filename_prefix")
        ));
        assert!(changed(
            |flow| flow.unwanted = Some(flow.description.clone())
        ));
        assert!(changed(|flow| flow.seed = Some(place("3", "model"))));
        assert!(job(&PictureSetup::default(), "A lamp").is_none());
    }

    #[test]
    fn only_the_finished_picture_is_taken() {
        let mut job = job(&setup(&example()), "A lamp").unwrap();
        let id = CHANCE.job;
        let png = b"\0\0\0\x01\0\0\0\x02\x89PNG\r\n\x1a\nrest";
        let executing = |node: &str, id: Uuid| {
            format!(r#"{{"type":"executing","data":{{"node":{node},"prompt_id":"{id}"}}}}"#)
        };
        for text in ["", "{", r#"{"type":"status","data":{"status":{}}}"#] {
            assert_eq!(job.hear(text), Heard::Nothing);
        }
        assert_eq!(job.hear(&executing("\"9\"", CHANCE.client)), Heard::Nothing);
        assert_eq!(job.hear(&executing("\"3\"", id)), Heard::Began);
        assert_eq!(job.see(png), None);
        assert_eq!(job.hear(&executing("\"9\"", id)), Heard::Sending);
        let progress = format!(r#"{{"type":"progress","data":{{"node":"9","prompt_id":"{id}"}}}}"#);
        assert_eq!(job.hear(&progress), Heard::Began);
        assert_eq!(job.see(png), Some(&png[8..]));
        for other in [
            &b""[..],
            b"\0\0\0\x01",
            b"\0\0\0\x03abcd\x89PNG\r\n\x1a\n",
            b"\0\0\0\x01abcd<html>",
        ] {
            assert_eq!(job.see(other), None);
        }
        assert_eq!(job.hear(&executing("null", id)), Heard::Over);
        assert_eq!(job.see(png), None);
    }

    #[test]
    fn everything_names_only_this_job() {
        let mut setup = setup(&example());
        setup.workflow.as_mut().unwrap().forget = true;
        let job = job(&setup, "A lamp").unwrap();
        let id = CHANCE.job.to_string();
        let calls: Vec<_> = job.stop().into_iter().chain(job.forget()).collect();
        let sent: Vec<_> = calls
            .iter()
            .map(|call| (call.url.expose().rsplit('/').next().unwrap(), body(call)))
            .collect();
        assert_eq!(
            sent,
            [
                ("queue", json!({ "delete": [id] })),
                ("interrupt", json!({ "prompt_id": id })),
                ("history", json!({ "delete": [id] })),
                ("free", json!({ "free_memory": true })),
            ]
        );
        assert_eq!(
            job.socket().url.expose(),
            &format!("http://localhost:8188/ws?clientId={}", CHANCE.client)
        );
    }
}
