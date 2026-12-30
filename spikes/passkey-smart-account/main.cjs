// Spike main: serves the WebAuthn page on localhost (secure context) and pipes
// enroll/verify payloads to the Go verifier (desktop#177, option B gates 1+2).
const { app, BrowserWindow } = require("electron");
const http = require("node:http");
const { readFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const page = readFileSync(path.join(__dirname, "page.html"));
let enrollment = null;

const server = http.createServer((req, res) => {
    if (req.method === "GET") { res.setHeader("content-type", "text/html"); res.end(page); return; }
    let body = "";
    req.on("data", c => (body += c));
    req.on("end", () => {
        if (req.url === "/enroll") {
            enrollment = body;
            console.log("[spike] enrollment captured");
            res.end("ok"); return;
        }
        if (req.url === "/verify") {
            try {
                const out = execFileSync("go", ["run", "."], {
                    input: JSON.stringify({ enroll: JSON.parse(enrollment), assert: JSON.parse(body) }),
                    encoding: "utf8", timeout: 60000, cwd: __dirname
                });
                console.log("[spike] go verifier:", out.trim());
                res.end(out.trim());
            } catch (e) {
                const msg = (e.stdout || "") + (e.stderr || e.message);
                console.log("[spike] go verifier FAILED:", msg.trim());
                res.end("GO ERROR: " + msg.trim());
            }
            return;
        }
        res.statusCode = 404; res.end();
    });
});

// Electron 45+: surface the macOS platform passkey sheet for navigator.credentials
// (gate 1 of desktop#177 — absent in 44, which hangs with "request already pending").
if (typeof app.configureWebAuthn === "function") {
    try {
        app.configureWebAuthn({ platformPasskeys: true });
        console.log("[spike] configureWebAuthn: platformPasskeys enabled");
    } catch (e) {
        console.log("[spike] configureWebAuthn(platformPasskeys) failed:", e.message);
        try { app.configureWebAuthn({ touchID: {} }); console.log("[spike] touchID authenticator enabled"); } catch (e2) { console.log("[spike] touchID failed too:", e2.message); }
    }
} else {
    console.log("[spike] app.configureWebAuthn NOT available in", process.versions.electron);
}

app.whenReady().then(() => {
    server.listen(0, "127.0.0.1", () => {
        const url = `http://localhost:${server.address().port}/`;
        console.log("[spike] serving", url);
        const win = new BrowserWindow({ width: 720, height: 560 });
        win.loadURL(url);
    });
});
app.on("window-all-closed", () => app.quit());
