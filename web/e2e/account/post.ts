import { createServer, type Server, type Socket } from "node:net";
import { openDatabase } from "./people";

interface Letter {
  to: string;
  text: string;
}

/** A mail server that keeps what it is sent, and the settings that use it. */
export class Post {
  private readonly letters: Letter[] = [];
  private readonly server: Server;

  private constructor(private readonly data: string) {
    this.server = createServer((socket) => this.serve(socket));
  }

  static async open(data: string): Promise<Post> {
    const post = new Post(data);
    await new Promise<void>((done) => post.server.listen(0, "127.0.0.1", done));
    const address = post.server.address();
    if (address === null || typeof address === "string") throw new Error("No port");
    const database = openDatabase(data);
    database
      .prepare(
        `INSERT OR REPLACE INTO mail_settings (only_one, host, port, security, sender)
         VALUES (1, '127.0.0.1', ?, 'none', 'post@inn.example')`,
      )
      .run(address.port);
    database.close();
    return post;
  }

  close(): void {
    const database = openDatabase(this.data);
    database.exec("DELETE FROM mail_settings");
    database.close();
    this.server.close();
  }

  /** The address in the newest letter with this page's link, once it is there. */
  async link(to: string, page: "reset" | "confirm-email" | "join"): Promise<string> {
    for (let tries = 0; tries < 50; tries += 1) {
      const at = this.letters.findLastIndex(
        (letter) => letter.to === to && letter.text.includes(`/${page}#`),
      );
      if (at >= 0) {
        const [letter] = this.letters.splice(at, 1);
        return `/${page}#${letter?.text.match(/#([\w-]+)/)?.[1]}`;
      }
      await new Promise((later) => setTimeout(later, 100));
    }
    throw new Error("No letter came");
  }

  private serve(socket: Socket): void {
    let [rest, to, text] = ["", "", ""];
    let reading = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    say("220 post.example");
    socket.on("error", () => {});
    socket.on("data", (data) => {
      const lines = (rest + data.toString()).split("\r\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        if (reading) {
          if (line !== ".") text += `${line}\n`;
          else {
            reading = false;
            // Long lines arrive in pieces, which mail programs join again.
            this.letters.push({ to, text: text.replaceAll("=\n", "").replaceAll("=3D", "=") });
            say("250 ok");
          }
        } else if (line === "DATA") {
          [reading, text] = [true, ""];
          say("354 go on");
        } else {
          to = line.match(/^RCPT TO:<(.*)>/)?.[1] ?? to;
          say(line === "QUIT" ? "221 bye" : "250 ok");
        }
      }
    });
  }
}
