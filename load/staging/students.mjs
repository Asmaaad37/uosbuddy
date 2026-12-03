// Launch fix 8: load-test students on the staging stack (for now the dev project), and real
// signed-in sessions for them. Dev signs sessions with asymmetric keys, so tokens can't be
// minted here (load/tokens.mjs only works on a local stack): each student signs in once with a
// one-time link, and k6 reuses those cookies.
//
//   node load/staging/students.mjs setup     # creates the students, writes staging-sessions.json
//   node load/staging/students.mjs cleanup   # deletes every load-test student again
//
// Needs STAGING_SUPABASE_URL, STAGING_ANON_KEY and STAGING_SERVICE_ROLE_KEY. Refuses production.
// Supabase allows about 30 sign-ins per 5 minutes from one address, so STUDENTS stays at 25 by
// default; k6 shares them between its virtual students.
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");

const PRODUCTION_REF = "abkievekwnvodmibnybz";
const EMAIL = (n) => `load-staging-${n}@example.com`;
const OUT = new URL("../staging-sessions.json", import.meta.url);

const url = process.env.STAGING_SUPABASE_URL;
const anonKey = process.env.STAGING_ANON_KEY;
const serviceKey = process.env.STAGING_SERVICE_ROLE_KEY;
if (!url || !anonKey || !serviceKey) {
  throw new Error("Set STAGING_SUPABASE_URL, STAGING_ANON_KEY and STAGING_SERVICE_ROLE_KEY");
}
if (url.includes(PRODUCTION_REF)) throw new Error("This is the production project. Stopping.");

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
const count = Number(process.env.STUDENTS || 25);

async function loadStudents() {
  const found = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    found.push(...data.users.filter((u) => u.email?.startsWith("load-staging-")));
    if (data.users.length < 1000) return found;
  }
}

async function cleanup() {
  const users = await loadStudents();
  for (const u of users) {
    const { error } = await admin.auth.admin.deleteUser(u.id);
    if (error) throw error;
  }
  if (fs.existsSync(OUT)) fs.rmSync(OUT);
  console.log(`deleted ${users.length} load-test students`);
}

/** The section with the most live classes, so "My week" has real work to do. */
async function busiestSection() {
  const { data, error } = await admin
    .from("timetable_entries")
    .select("class_group_id")
    .eq("live", true)
    .limit(5000);
  if (error) throw error;
  const tally = new Map();
  for (const e of data) tally.set(e.class_group_id, (tally.get(e.class_group_id) ?? 0) + 1);
  const [id] = [...tally].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!id) throw new Error("No published timetable on staging: publish one first");
  const { data: group, error: groupError } = await admin
    .from("class_groups")
    .select("id, department_id, program_id, intake_year, section")
    .eq("id", id)
    .single();
  if (groupError) throw groupError;
  const { data: dept, error: deptError } = await admin
    .from("departments")
    .select("university_id")
    .eq("id", group.department_id)
    .single();
  if (deptError) throw deptError;
  return { ...group, university_id: dept.university_id };
}

async function setup() {
  await cleanup();
  const group = await busiestSection();
  const sessions = [];
  for (let n = 1; n <= count; n++) {
    const email = EMAIL(n);
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
    });
    if (error) throw error;
    const id = created.user.id;
    const { error: profileError } = await admin
      .from("profiles")
      .update({
        verification_status: "verified",
        verification_method: "document",
        verified_at: new Date().toISOString(),
        onboarding_step: 4,
        guidelines_accepted_at: new Date().toISOString(),
        university_id: group.university_id,
        department_id: group.department_id,
        program_id: group.program_id,
        batch_year: group.intake_year,
        section: group.section,
        full_name: `Load Student ${n}`,
        handle: `load_staging_${n}`,
      })
      .eq("id", id);
    if (profileError) throw profileError;
    const { error: settingsError } = await admin
      .from("timetable_settings")
      .upsert({ user_id: id, class_group_id: group.id });
    if (settingsError) throw settingsError;
    sessions.push({ id, cookie: await signIn(email) });
  }
  fs.writeFileSync(OUT, JSON.stringify({ sessions }));
  console.log(`${sessions.length} students in one section, sessions written (valid for an hour)`);
}

/** Signs in with a one-time link and returns the Cookie header the app expects. */
async function signIn(email) {
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error) throw error;
  const anon = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data: verified, error: verifyError } = await anon.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: "magiclink",
  });
  if (verifyError) throw verifyError;
  const jar = [];
  const ssr = createServerClient(url, anonKey, {
    cookies: { getAll: () => [], setAll: (cs) => jar.push(...cs) },
  });
  await ssr.auth.setSession({
    access_token: verified.session.access_token,
    refresh_token: verified.session.refresh_token,
  });
  return jar.map((c) => `${c.name}=${c.value}`).join("; ");
}

const command = process.argv[2];
if (command === "setup") await setup();
else if (command === "cleanup") await cleanup();
else throw new Error("Usage: node load/staging/students.mjs setup|cleanup");
