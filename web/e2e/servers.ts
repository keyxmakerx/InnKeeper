import { PASSWORD, totp } from "./account/people";

export const SETUP_CODE = "seven brass kettles";

/** Until a server has its first admin it does nothing but ask for one. This goes
    through that at every server but the one on which a test does it. */
export default async function setUpServers() {
  const ports = [8080, 8090, 8091, 8092, 8093, 8094, 8095, 8096, 8097];
  await Promise.all(ports.map((port) => setUp(`http://localhost:${port}`)));
}

export async function setUp(origin: string) {
  const api = `${origin}/admin/api/setup`;
  const isDone = async () => ((await (await fetch(api)).json()) as { done: boolean }).done;
  if (await isDone()) return;
  let token = "";
  const post = async (path: string, body: object) => {
    const answer = await fetch(`${api}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, "x-innkeeper-setup": token },
      body: JSON.stringify(body),
    });
    if (!answer.ok) throw new Error(`${path} answered ${answer.status} at ${origin}`);
    return (await answer.json()) as Record<string, string>;
  };
  token = (await post("begin", { code: SETUP_CODE })).token!;
  const { secret } = await post("account/start", {});
  const admin = { email: "first@desk.example", password: PASSWORD, totp: totp(secret!), agreement: { adult: true, terms: 1 } };
  await post("account/finish", admin);
  // The service starts anew.
  while (!(await isDone().catch(() => false))) await new Promise((next) => setTimeout(next, 100));
}
