// Copies the built extension into the website, which publishes it at https://joshuamp3.github.io/Log-Notes/paperback/. That's the address people add in Paperback.
import fs from "node:fs";
const to = "../web/paperback/";
fs.mkdirSync(to, { recursive: true });
fs.rmSync(to + "LogNotes", { recursive: true, force: true });
fs.cpSync("bundles/LogNotes", to + "LogNotes", { recursive: true });
fs.copyFileSync("bundles/versioning.json", to + "versioning.json");
