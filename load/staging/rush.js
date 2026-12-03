// Launch fix 8: load tests through the real app (Next.js on a Vercel preview, data from the
// staging project), not just the database.
//
//   SCENARIO=rush   The 8 am rush: students of one section open Explore, then the timetable,
//                   all arriving within 5 minutes. Audit target: p95 < 300 ms, errors < 1%.
//   SCENARIO=alert  A section-wide change alert: everyone opens Notifications and the
//                   timetable within 90 seconds (pushes are spread over 90 s since fix 5).
//                   For the full picture, publish a timetable change for that section in
//                   /admin/timetable just before starting it.
//
//   k6 run -e BASE=https://<preview>.vercel.app -e BYPASS=<secret> -e SCENARIO=rush load/staging/rush.js
//
// Sessions come from load/staging/students.mjs setup (valid for an hour).
import http from "k6/http";
import { check, sleep } from "k6";

const { sessions } = JSON.parse(open("../staging-sessions.json"));
const BASE = __ENV.BASE;
const VUS = Number(__ENV.VUS || 500);
const SCENARIO = __ENV.SCENARIO || "rush";
if (!BASE) throw new Error("Set BASE to the preview's address");

const stages = {
  rush: [
    { duration: "5m", target: VUS },
    { duration: "1m", target: VUS },
    { duration: "30s", target: 0 },
  ],
  alert: [
    { duration: "90s", target: VUS },
    { duration: "2m", target: VUS },
    { duration: "30s", target: 0 },
  ],
}[SCENARIO];
if (!stages) throw new Error("SCENARIO is rush or alert");

// One student, a few times: the round trip from the load machine, to subtract from the peak run.
const baseline = VUS === 1;

export const options = {
  scenarios: {
    students: baseline
      ? { executor: "per-vu-iterations", vus: 1, iterations: 5 }
      : { executor: "ramping-vus", stages },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    // A redirect to /login is not an HTTP failure, so also require the pages to load.
    checks: ["rate>0.99"],
    "http_req_duration{name:explore}": ["p(95)<300"],
    "http_req_duration{name:timetable}": ["p(95)<300"],
    "http_req_duration{name:notifications}": ["p(95)<300"],
  },
};

// The first few failures, so a broken run says why (a redirect to /login = a bad session).
let logged = 0;
function visit(path, name, cookie) {
  const headers = { Cookie: cookie };
  // Vercel's "Protection Bypass for Automation": previews otherwise need a Vercel login.
  if (__ENV.BYPASS) headers["x-vercel-protection-bypass"] = __ENV.BYPASS;
  const r = http.get(`${BASE}${path}`, { headers, redirects: 0, tags: { name } });
  const ok = check(r, { [`${name} 200`]: (res) => res.status === 200 });
  if (!ok && logged < 5) {
    logged++;
    console.warn(`${name} ${r.status} ${r.headers.Location || ""} ${r.error || ""}`);
  }
}

export default function () {
  const { cookie } = sessions[(__VU - 1) % sessions.length];
  if (SCENARIO === "rush") {
    visit("/explore", "explore", cookie);
    sleep(2 + Math.random() * 3);
    visit("/timetable", "timetable", cookie);
  } else {
    visit("/notifications", "notifications", cookie);
    sleep(1 + Math.random() * 2);
    visit("/timetable", "timetable", cookie);
  }
  // A student reads for a while before opening anything else.
  sleep(baseline ? 1 : 20 + Math.random() * 20);
}
