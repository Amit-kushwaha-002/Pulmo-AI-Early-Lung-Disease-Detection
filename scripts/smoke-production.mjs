// Uses a synthetic account and non-medical generated PNG to exercise the production HTTP contract.
// The temporary synthetic patient is deleted in finally. The test account remains for auditing.
import assert from "node:assert/strict";
import crypto from "node:crypto";
const base = "https://pulmo-ai-early-lung-disease-detection.vercel.app";
const run = crypto.randomBytes(6).toString("hex");
const name = "Pulmo automated test " + run;
const email = "pulmo-smoke-" + run + "@example.invalid";
const password = "Test!" + crypto.randomBytes(20).toString("base64url");
let cookie = "", patientId = "";
const sample = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGUlEQVR4nGNsaGhgIAUwkaR6VMOohiGlAQDJTAGgLgFHggAAAABJRU5ErkJggg==", "base64");
function form(data) { return new URLSearchParams(data); }
async function req(path, options = {}) {
  return fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(45000), ...options });
}
function verifyCookie(res) {
  const setCookie = res.headers.get("set-cookie") || "";
  assert.match(setCookie, /^token=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Secure/i);
  return setCookie.split(";")[0];
}
function upload() {
  const data = new FormData();
  data.append("file", new Blob([sample], {type:"image/png"}), "synthetic.png");
  return data;
}
try {
  const health = await req("/health");
  assert.equal(health.status, 200);
  const state = await health.json();
  assert.equal(state.database, "connected");
  assert.equal(state.ai, "connected");
  console.log("PASS: live backend health");
  const anon = await req("/doctorprofile");
  assert.equal(anon.status, 302);
  assert.equal((await req("/predict", {method:"POST", body:upload()})).status, 401);
  assert.equal((await req("/api/inference", {method:"POST", body:upload()})).status, 401);
  console.log("PASS: doctor routes and direct inference are protected");
  const signup = await req("/signup", {method:"POST", body:form({username:name,email,password,confirmPassword:password})});
  assert.equal(signup.status, 302, "Registration must redirect after successful creation");
  cookie = verifyCookie(signup);
  console.log("PASS: synthetic account registration and session cookie (" + email + ")");
  const login = await req("/login", {method:"POST", body:form({email,password})});
  assert.equal(login.status, 302);
  cookie = verifyCookie(login);
  const profile = await req("/doctorprofile", {headers:{Cookie:cookie}});
  assert.equal(profile.status, 200);
  assert.ok((await profile.text()).includes(email), 'Authenticated profile must display the test account email');
  console.log("PASS: login and authenticated profile");
  const created = await req("/addPatient", {method:"POST", headers:{Cookie:cookie}, body:form({name:"Synthetic smoke patient " + run, dob:"2000-01-01",gender:"Other",diagnosis:"Synthetic contract test; no medical data"})});
  assert.equal(created.status, 302);
  const listed = await req("/patientlist", {headers:{Cookie:cookie}});
  assert.equal(listed.status, 200);
  const page = await listed.text();
  assert.match(page, new RegExp("Synthetic smoke patient " + run));
  const match = page.match(/action="\/patientlist\/([a-f\d]{24})\?_method=DELETE"/i);
  assert.ok(match, "Synthetic patient id must be present");
  patientId = match[1];
  const detail = await req("/patient/" + patientId,{headers:{Cookie:cookie}});
  assert.equal(detail.status,200);
  assert.ok((await detail.text()).includes("Synthetic smoke patient " + run));
  console.log("PASS: patient creation, scoped list and live detail page");
  const pred = await req("/predict", {method:"POST",headers:{Cookie:cookie},body:upload()});
  assert.equal(pred.status, 200, "Authenticated upload must reach the deployed model");
  const output = await pred.json();
  assert.ok(["Disease Detected","Normal / Low Risk"].includes(output.status));
  assert.ok(Array.isArray(output.predictions) || typeof output.top_prediction === "string");
  console.log("PASS: actual model prediction endpoint responded to a synthetic PNG (no clinical interpretation)");
  const updatedProfile = await req("/doctorprofile",{headers:{Cookie:cookie}});
  assert.equal(updatedProfile.status,200);
  const updatedHtml = await updatedProfile.text();
  assert.match(updatedHtml, /id="totalScans">1<\/h2>/);
  assert.ok(updatedHtml.includes(name));
  console.log("PASS: successful inference increments real dashboard scan count");
  await req("/patientlist/" + patientId, {method:"DELETE",headers:{Cookie:cookie}}).then(r=>assert.equal(r.status,302));
  patientId = "";
  const after = await req("/patientlist",{headers:{Cookie:cookie}});
  assert.equal(after.status,200);
  assert.ok(!(await after.text()).includes("Synthetic smoke patient " + run));
  console.log("PASS: synthetic patient deleted");
  const logout = await req("/logout",{headers:{Cookie:cookie}});
  assert.equal(logout.status,302);
  assert.match(logout.headers.get("set-cookie")||"",/token=;/);
  console.log("PASS: logout clears auth cookie");
} finally {
  if (patientId && cookie) {
    await req("/patientlist/" + patientId,{method:"DELETE",headers:{Cookie:cookie}}).catch(()=>{});
  }
}
