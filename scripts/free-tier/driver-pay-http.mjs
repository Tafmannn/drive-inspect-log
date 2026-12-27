#!/usr/bin/env node
/** Real Auth + PostgREST checks; synthetic identities on a positively marked disposable DB.
 * Works with direct loopback Auth/REST services, or local Supabase gateway when
 * AXENTRA_LOCAL_AUTH_URL, AXENTRA_LOCAL_REST_URL and LOCAL_SUPABASE_ANON_KEY
 * are set. No hosted URLs, no production credentials, no payment or email calls.
 */
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const allowedUrl = (value, fallback) => {
  const u = new URL(value || fallback);
  assert.equal(u.protocol, 'http:', 'Only loopback HTTP is permitted');
  assert.equal(u.hostname, '127.0.0.1', 'Refusing non-loopback API');
  assert.ok(['54321', '54323', '54324'].includes(u.port), 'Refusing non-test port');
  assert.ok(!u.username && !u.password && !u.search && !u.hash, 'Unsafe URL');
  return u.toString().replace(/\/$/, '');
};
const auth = allowedUrl(process.env.AXENTRA_LOCAL_AUTH_URL, 'http://127.0.0.1:54323');
const rest = allowedUrl(process.env.AXENTRA_LOCAL_REST_URL, 'http://127.0.0.1:54324');
const apiKey = process.env.LOCAL_SUPABASE_ANON_KEY;
assert.equal(process.env.AXENTRA_DISPOSABLE_DB, 'YES');
assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.PGPORT, '54322');
for (const name of ['AXENTRA_TARGET_DB_URL', 'DATABASE_URL', 'SUPABASE_DB_URL', 'STAGING_DB_URL']) {
  assert.ok(!process.env[name], `Refusing hosted connection variable ${name}`);
}
for (const name of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR']) assert.ok(!process.env[name], 'Refusing connection override '+name);
const env = { ...process.env, PGUSER: 'postgres', PGDATABASE: 'postgres', PGPASSWORD: 'postgres', PGSSLMODE: 'disable' };
const sql = (statement) => execFileSync('psql', ['-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], { env, input: statement, encoding: 'utf8', timeout: 30_000 }).trim();
assert.equal(sql("select shobj_description(oid,'pg_database') from pg_database where datname=current_database();"), 'axentra-local-disposable', 'Refusing unmarked database');
const uuid = (v) => { assert.match(v, /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i); return `'${v}'::uuid`; };
const run = randomUUID();
const orgA = randomUUID(), orgB = randomUUID(), driver = randomUUID(), job = randomUUID(), jobRun = randomUUID();
const client = randomUUID();
let checks = 0;
async function http(base, path, { token, method = 'POST', data, headers = {} } = {}) {
  const response = await fetch(`${base}${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json', ...(apiKey ? { apikey: apiKey } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  const body = await response.json();
  return { status: response.status, body };
}
function checked(label) { checks += 1; console.log(`PASS ${label}`); }
function ok(result, label) { assert.ok(result.status >= 200 && result.status < 300, `${label}: HTTP ${result.status}: ${result.body?.message || result.body?.error_description || 'unexpected response'}`); return result.body; }
function denied(result, label, pattern) {
  assert.ok([400, 401, 403, 404, 406, 409].includes(result.status), `${label}: unexpected HTTP ${result.status}`);
  if (pattern) assert.match(String(result.body?.message || result.body?.error_description || ''), pattern, label);
  checked(label);
}
async function identity(label, role, org, status = 'active') {
  const email = `axentra-pay-http-${label}-${run}@example.com`;
  const password = `T3st!-${randomBytes(22).toString('hex')}`;
  const signed = ok(await http(auth, '/signup', { data: { email, password } }), `${label} signup`);
  const id = signed.user?.id || signed.id;
  uuid(id);
  const orgValue = org ? uuid(org) : 'NULL';
  const clientValue = role === 'client' ? uuid(client) : 'NULL';
  sql(`UPDATE public.user_profiles SET role='${role}',org_id=${orgValue},client_id=${clientValue},account_status='${status}' WHERE auth_user_id=${uuid(id)};`);
  const session = ok(await http(auth, '/token?grant_type=password', { data: { email, password } }), `${label} real password sign-in`);
  assert.equal(session.user?.id, id);
  assert.equal(typeof session.access_token, 'string');
  checked(`${label} real Auth sign-in`);
  return { id, email, token: session.access_token };
}
function rpc(name, token, data) { return http(rest, `/rpc/${name}`, { token, data }); }
const rules = { schema_version: 1, base_stack: 'single', rounding: 'half_up_per_component', partial_day: 'full_day', hourly_breaks: 'approved_net_hours', abort: { mode: 'full_agreed' }, expense_policy: { allowed_categories: ['fuel'], receipt_required: true }, components: [{ kind: 'per_mile', rate: '0.6000', unit: 'mile' }] };
const read = { p_org_id: orgA, p_driver_profile_id: driver };
const activate = { ...read, p_effective_from: null, p_verified_reference: 'Synthetic HTTP fixture', p_currency: 'GBP', p_currency_exponent: 2, p_vat_mode: 'none', p_vat_rate: 0, p_settlement_cycle: 'weekly', p_rules: rules, p_reason: 'Synthetic HTTP activation', p_request_id: randomUUID() };
const plan = { p_org_id: orgA, p_job_id: job, p_expected_run_id: jobRun, p_reason: 'Synthetic HTTP assignment', p_request_id: randomUUID(), p_split: null };
// Batch 05a: Driver Pay is off unless switched on; this disposable stack switches it on.
sql(`INSERT INTO public.app_settings(key,value) VALUES('DRIVER_PAY_ENABLED','true'::jsonb) ON CONFLICT(key) DO UPDATE SET value=excluded.value;`);
sql(`INSERT INTO public.organisations(id,name) VALUES(${uuid(orgA)},'Synthetic HTTP A ${run}'),(${uuid(orgB)},'Synthetic HTTP B ${run}'); INSERT INTO public.clients(id,org_id,name) VALUES(${uuid(client)},${uuid(orgA)},'Synthetic HTTP client');`);
const admin = await identity('admin', 'admin', orgA);
const superAdmin = await identity('super', 'super_admin', orgA);
const driverUser = await identity('driver', 'driver', orgA);
const otherAdmin = await identity('other', 'admin', orgB);
const suspended = await identity('suspended', 'admin', orgA, 'suspended');
const customer = await identity('customer', 'client', null);
sql(`INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(${uuid(driver)},${uuid(driverUser.id)},${uuid(orgA)},'Synthetic driver');
INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
VALUES(${uuid(job)},${uuid(orgA)},${uuid(driver)},${uuid(jobRun)},'TESTHTTP','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',100.25,65,true);`);
denied(await rpc('driver_pay_list_agreement_versions', undefined, read), 'anon cannot list pay agreements', /permission denied/i);
for (const [label, user, pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
  denied(await rpc('driver_pay_activate_agreement_version', user.token, activate), `${label} cannot activate`, pattern);
  denied(await rpc('driver_pay_plan_job_segments', user.token, plan), `${label} cannot plan segments`, pattern);
  denied(await rpc('driver_pay_list_agreement_versions', user.token, read), `${label} cannot read agreement`, pattern);
}
const first = ok(await rpc('driver_pay_activate_agreement_version', admin.token, activate), 'admin activates agreement');
assert.equal(first.version_no, 1); assert.equal(first.rules.components[0].rate, '0.6000'); checked('admin activates exact decimal agreement');
const again = ok(await rpc('driver_pay_activate_agreement_version', admin.token, activate), 'retry activation');
assert.equal(first.id, again.id); checked('idempotent HTTP retry');
const list = ok(await rpc('driver_pay_list_agreement_versions', superAdmin.token, read), 'super admin reads agreement');
assert.equal(list.length, 1); assert.equal(list[0].id, first.id); checked('super admin inherits agreement read');
const preview = { p_org_id: orgA, p_agreement_version_id: first.id, p_context: {event:'segment',planned_miles:'150'} };
denied(await rpc('driver_pay_preview_agreement', undefined, preview), 'anonymous preview denied', /permission denied/i);
for (const [label,user,pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
  denied(await rpc('driver_pay_preview_agreement', user.token, preview), label+' preview denied',pattern);
}
for (const [label,user] of [['admin',admin],['super admin',superAdmin]]) {
  const calculated=ok(await rpc('driver_pay_preview_agreement',user.token,preview),label+' preview');
  assert.equal(calculated.gross_minor,'9000'); assert.equal(calculated.preview_only,true);
  assert.equal(calculated.agreement_version_id,first.id); checked(label+' authoritative read-only preview');
}
denied(await rpc('driver_pay_preview_agreement', admin.token,{...preview,p_context:{event:'segment',odometer_miles:'150'}}), 'odometer input rejected', /DRIVER_PAY_CALC_UNKNOWN_INPUT/);
denied(await rpc('driver_pay_preview_agreement', admin.token,{...preview,p_agreement_version_id:randomUUID()}), 'unknown agreement denied', /DRIVER_PAY_AGREEMENT_NOT_FOUND/);
const segs = ok(await rpc('driver_pay_plan_job_segments', admin.token, plan), 'admin plans job');
assert.equal(segs.length, 1); assert.equal(Number(segs[0].planned_road_miles), 100.25);
const listed = ok(await rpc('driver_pay_list_job_segments', superAdmin.token, { p_org_id: orgA, p_job_id: job }), 'list segment');
assert.equal(listed.length, 1); assert.equal(listed[0].assignment.agreement_version_id, first.id); checked('run-scoped HTTP rate lock');
const evidenceArgs = {p_org_id:orgA,p_segment_id:segs[0].id};
denied(await rpc('driver_pay_review_segment_evidence',admin.token,evidenceArgs),'unperformed status cannot generate evidence review',/DRIVER_PAY_WORK_NOT_PERFORMED/);
const pickup= randomUUID(), delivery=randomUUID();
sql(`UPDATE public.jobs SET status='delivery_complete',job_date=current_date WHERE id=${uuid(job)};
INSERT INTO public.inspections(id,job_id,org_id,run_id,type,inspected_at,odometer,driver_signature_url,customer_signature_url)
VALUES(${uuid(pickup)},${uuid(job)},${uuid(orgA)},${uuid(jobRun)},'pickup',now(),1000,'synthetic/pickup-driver','synthetic/pickup-customer'),
(${uuid(delivery)},${uuid(job)},${uuid(orgA)},${uuid(jobRun)},'delivery',now(),1500,'synthetic/delivery-driver','synthetic/delivery-customer');
INSERT INTO public.photos(job_id,org_id,run_id,inspection_id,type,url) VALUES
(${uuid(job)},${uuid(orgA)},${uuid(jobRun)},${uuid(pickup)},'pickup_front','synthetic/pickup.jpg'),
(${uuid(job)},${uuid(orgA)},${uuid(jobRun)},${uuid(delivery)},'delivery_front','synthetic/delivery.jpg');`);
denied(await rpc('driver_pay_review_segment_evidence',undefined,evidenceArgs),'anonymous evidence review denied',/permission denied/i);
for (const [label,user,pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
  denied(await rpc('driver_pay_review_segment_evidence',user.token,evidenceArgs),label+' evidence review denied',pattern);
  denied(await rpc('driver_pay_list_earnings',user.token,{p_org_id:orgA,p_driver_profile_id:driver}),label+' list earnings denied',pattern);
}
const evidence=ok(await rpc('driver_pay_review_segment_evidence',admin.token,evidenceArgs),'admin evidence review');
assert.match(evidence.fingerprint,/^[a-f0-9]{64}$/); assert.equal(evidence.planned_miles,100.25); checked('current evidence bound to planned mileage');
const workArgs={...evidenceArgs,p_evidence_fingerprint:evidence.fingerprint,p_approved_facts:{},p_review_reference:'Synthetic evidence verification',p_reason:'Synthetic work record',p_request_id:randomUUID()};
denied(await rpc('driver_pay_record_segment_work',admin.token,{...workArgs,p_approved_facts:{planned_miles:'500'}}),'forged payable mileage refused',/DRIVER_PAY_INVALID_WORK_FACTS/);
denied(await rpc('driver_pay_record_segment_work',admin.token,{...workArgs,p_evidence_fingerprint:'0'.repeat(64)}),'forged fingerprint refused',/DRIVER_PAY_EVIDENCE_CHANGED/);
const work=ok(await rpc('driver_pay_record_segment_work',admin.token,workArgs),'pending work recorded');
const pending=ok(await rpc('driver_pay_list_work_records',admin.token,{p_org_id:orgA,p_driver_profile_id:driver}),'pending listing');
assert.equal(pending.length,1); assert.equal(pending[0].review_state,'pending'); assert.equal(sql(`select count(*) from driver_pay.earning_events where org_id=${uuid(orgA)};`),'0');checked('pending work creates no payable');
const approval={p_org_id:orgA,p_work_record_id:work.id,p_evidence_fingerprint:evidence.fingerprint,p_reason:'Verified synthetic approval',p_request_id:randomUUID()};
for (const [label,user,pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
  denied(await rpc('driver_pay_approve_segment_evidence',user.token,approval),label+' earning approval denied',pattern);
}
denied(await rpc('driver_pay_approve_segment_evidence',admin.token,{...approval,p_evidence_fingerprint:'0'.repeat(64)}),'approval with changed fingerprint denied',/DRIVER_PAY_EVIDENCE_NOT_CURRENT/);
// Two simultaneous approval requests with the same id must be idempotent.
const [approvedA,approvedB]=await Promise.all([rpc('driver_pay_approve_segment_evidence',admin.token,approval),rpc('driver_pay_approve_segment_evidence',superAdmin.token,approval)]);
const accepted=ok(approvedA,'admin approval'); const acceptedRetry=ok(approvedB,'concurrent exact approval retry');
assert.equal(accepted.earning.id,acceptedRetry.earning.id);assert.equal(accepted.earning.gross_minor,'6015');checked('concurrent approval posts exactly one server-calculated earning');
denied(await rpc('driver_pay_approve_segment_evidence',admin.token,{...approval,p_request_id:randomUUID()}),'new request cannot duplicate earning',/DRIVER_PAY_ALREADY_APPROVED/);
const earningsArgs={p_org_id:orgA,p_driver_profile_id:driver};
const earnings=ok(await rpc('driver_pay_list_earnings',superAdmin.token,earningsArgs),'super admin pay list');
assert.equal(earnings.length,1);assert.equal(earnings[0].eligibility,'payable');checked('approved earning is payable');
sql(`UPDATE public.photos SET url='synthetic/changed.jpg' WHERE job_id=${uuid(job)} AND inspection_id=${uuid(delivery)};`);
const held=ok(await rpc('driver_pay_list_earnings',admin.token,earningsArgs),'held earning list');
assert.equal(held.length,1);assert.equal(held[0].eligibility,'held:DRIVER_PAY_EVIDENCE_CHANGED');assert.equal(held[0].gross_minor,'6015');checked('late evidence holds original amount without rewriting');
// Part 4–6: private workspace, cutoff, closed draft and claimant-funded approval.
const dates=JSON.parse(sql(`select json_build_object('today',current_date,'previous',date_trunc('week',now())::date-7)::text;`));
const draftArgs={...read,p_cycle:'weekly',p_starts_on:dates.previous};
const expenseId=randomUUID(), receiptId=randomUUID();
sql(`INSERT INTO public.expenses(id,job_id,org_id,date,amount,currency,category,run_id,ownership_source,funded_by,claimant_driver_profile_id,incurred_by_driver_profile_id)
VALUES(${uuid(expenseId)},${uuid(job)},${uuid(orgA)},current_date,17.89,'GBP','fuel',${uuid(jobRun)},'admin_on_behalf','driver_personal',${uuid(driver)},${uuid(driver)});
INSERT INTO public.expense_receipts(id,expense_id,url,backend,backend_ref) VALUES(${uuid(receiptId)},${uuid(expenseId)},'synthetic://receipt','supabase','synthetic-http-receipt');`);
const expArgs={p_org_id:orgA,p_expense_id:expenseId,p_segment_id:segs[0].id};
const jobArgs={p_org_id:orgA,p_from:dates.today,p_to:dates.today};
for(const [label,user,pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
 denied(await rpc('driver_pay_review_settlement_draft',user.token,draftArgs),label+' draft read denied',pattern);
 denied(await rpc('driver_pay_review_expense',user.token,expArgs),label+' reimbursement review denied',pattern);
 denied(await rpc('driver_pay_workspace_jobs',user.token,jobArgs),label+' job cost access denied',pattern);
 denied(await rpc('driver_pay_jobs_to_review',user.token,{p_org_id:jobArgs.p_org_id}),label+' jobs to review denied',pattern);
 denied(await rpc('driver_pay_list_paid_outside',user.token,{p_org_id:jobArgs.p_org_id}),label+' already paid list denied',pattern);
 denied(await rpc('driver_pay_mark_paid_outside',user.token,{p_org_id:jobArgs.p_org_id,p_driver_profile_id:driver,p_items:[{segment:segs[0].id}],p_paid_on:dates.previous,p_method:'cash',p_reason:'Denied test',p_request_id:randomUUID()}),label+' marking already paid denied',pattern);
 denied(await rpc('driver_pay_undo_paid_outside',user.token,{p_org_id:jobArgs.p_org_id,p_entry_id:randomUUID(),p_reason:'Denied test',p_request_id:randomUUID()}),label+' undoing already paid denied',pattern);
}
denied(await rpc('driver_pay_review_settlement_draft',admin.token,draftArgs),'missing pilot cutoff denied',/DRIVER_PAY_CUTOFF_REQUIRED/);
denied(await rpc('driver_pay_set_pilot_cutoff',admin.token,{...read,p_starts_on:dates.today,p_verified_reference:'Synthetic cutoff',p_reason:'Test',p_request_id:randomUUID()}),'admin cannot enable cutoff',/PERMISSION_DENIED|SUPER_ADMIN_ONLY/);
denied(await rpc('driver_pay_set_pilot_cutoff',superAdmin.token,{...read,p_starts_on:dates.previous,p_verified_reference:'Synthetic cutoff',p_reason:'Test',p_request_id:randomUUID()}),'super admin cannot backdate cutoff',/DRIVER_PAY_NO_HISTORICAL_CUTOFF/);
// Trusted synthetic earlier cutoff so the closed-period HTTP draft path can be exercised.
sql(`INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
VALUES(${uuid(orgA)},${uuid(driver)},date_trunc('week',now())::date-7,'Synthetic only','Test',${uuid(superAdmin.id)},${uuid(randomUUID())});`);
const draft=ok(await rpc('driver_pay_review_settlement_draft',admin.token,draftArgs),'closed draft review');
const draftRequest={...draftArgs,p_fingerprint:draft.fingerprint,p_reason:'Synthetic draft',p_request_id:randomUUID()};
denied(await rpc('driver_pay_prepare_settlement_draft',admin.token,{...draftRequest,p_fingerprint:'0'.repeat(64)}),'forged draft fingerprint denied',/DRIVER_PAY_DRAFT_SOURCE_CHANGED/);
const [draftA,draftB]=await Promise.all([rpc('driver_pay_prepare_settlement_draft',admin.token,draftRequest),rpc('driver_pay_prepare_settlement_draft',superAdmin.token,draftRequest)]);
assert.equal(ok(draftA,'draft creation').id,ok(draftB,'draft retry').id); checked('concurrent draft preparation creates one revision');
const exp=ok(await rpc('driver_pay_review_expense',admin.token,expArgs),'review expense');
assert.equal(exp.gross_minor,'1789');
const expenseRequest={...expArgs,p_fingerprint:exp.fingerprint,p_review_reference:'Synthetic receipt',p_reason:'Synthetic reimbursable expense',p_request_id:randomUUID()};
denied(await rpc('driver_pay_approve_expense',admin.token,{...expenseRequest,p_fingerprint:'0'.repeat(64)}),'forged expense fingerprint denied',/DRIVER_PAY_EXPENSE_EVIDENCE_CHANGED/);
const [expenseA,expenseB]=await Promise.all([rpc('driver_pay_approve_expense',admin.token,expenseRequest),rpc('driver_pay_approve_expense',superAdmin.token,expenseRequest)]);
assert.equal(ok(expenseA,'expense approval').id,ok(expenseB,'expense retry').id);checked('concurrent expense approval creates one reimbursement');
denied(await rpc('driver_pay_approve_expense',admin.token,{...expenseRequest,p_request_id:randomUUID()}),'duplicate expense approval refused',/DRIVER_PAY_EXPENSE_ALREADY_APPROVED/);
const jobCosts=ok(await rpc('driver_pay_workspace_jobs',superAdmin.token,jobArgs),'workspace costs');
assert.equal(Number(jobCosts.find(j=>j.id===job).planned_miles),100.25);
assert.equal(jobCosts.find(j=>j.id===job).odometer_miles,'500');checked('workspace separates planned and odometer miles');
assert.equal(ok(await rpc('driver_pay_list_settlement_drafts',admin.token,read),'draft list').length,1);checked('one draft in authorised list');
assert.equal(ok(await rpc('driver_pay_list_expense_reviews',admin.token,read),'expense list')[0].state,'payable');checked('approved expense in authorised review list');

// Batch 02: real JWTs, exact retries, scope and bank duplicate checks.
// The historical cutoff above precedes the agreement activated in this run;
// trusted synthetic opening only so the normal API never backdates an agreement.
const openingReq={...read,p_currency:'GBP',p_currency_exponent:2,p_signed_minor:'0',p_reference:'Synthetic opening balance',p_reason:'Verified fixture',p_request_id:randomUUID()};
denied(await rpc('driver_pay_verify_opening_balance',admin.token,openingReq),'admin cannot verify opening balance',/PERMISSION_DENIED|SUPER_ADMIN_ONLY/);
sql(`INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
VALUES(${uuid(orgA)},${uuid(driver)},'GBP',2,0,date_trunc('week',now())::date-7,'Synthetic opening','Test',${uuid(randomUUID())},${uuid(superAdmin.id)});`);
const approvalId=ok(expenseA,'approved expense').id;
const urgentScope={p_org_id:orgA,p_approval_id:approvalId};
for(const [label,user,pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
 denied(await rpc('driver_pay_review_urgent_reimbursement',user.token,urgentScope),label+' urgent reimbursement denied',pattern);
 denied(await rpc('driver_pay_list_locked_settlements',user.token,read),label+' locked settlements denied',pattern);
 denied(await rpc('driver_pay_list_payments',user.token,read),label+' cash history denied',pattern);
 denied(await rpc('driver_pay_finance_export',user.token,{p_org_id:orgA,p_from:dates.today,p_to:dates.today}),label+' accounting export denied',pattern);
}
const urgent=ok(await rpc('driver_pay_review_urgent_reimbursement',admin.token,urgentScope),'urgent review');
const urgentReq={...urgentScope,p_fingerprint:urgent.fingerprint,p_reason:'Synthetic urgent reimbursement',p_request_id:randomUUID()};
denied(await rpc('driver_pay_approve_urgent_reimbursement',admin.token,{...urgentReq,p_fingerprint:'0'.repeat(64)}),'forged urgent lock rejected',/DRIVER_PAY_LOCK_REVIEW_CHANGED/);
const [lockedA,lockedB]=await Promise.all([rpc('driver_pay_approve_urgent_reimbursement',admin.token,urgentReq),rpc('driver_pay_approve_urgent_reimbursement',superAdmin.token,urgentReq)]);
const settlement=ok(lockedA,'lock urgent');assert.equal(settlement.id,ok(lockedB,'lock retry').id);assert.equal(settlement.due_minor,'1789');checked('concurrent urgent approval locks exactly once');
const paymentReq={...read,p_currency:'GBP',p_currency_exponent:2,p_amount_minor:'1000',p_paid_on:dates.today,p_bank_reference:'Synthetic Bank '+run,p_allocations:[{settlement_id:settlement.id,amount_minor:'1000'}],p_confirm_credit:false,p_confirm_similar:false,p_reason:'Verified synthetic transfer',p_request_id:randomUUID()};
denied(await rpc('driver_pay_record_payment',otherAdmin.token,paymentReq),'other organisation cannot record cash',/DRIVER_PAY_ORGANISATION_NOT_FOUND/);
denied(await rpc('driver_pay_record_payment',driverUser.token,paymentReq),'driver cannot record cash',/DRIVER_PAY_ADMIN_ONLY/);
denied(await rpc('driver_pay_record_payment',admin.token,{...paymentReq,p_amount_minor:'1001'}),'overpayment requires advance confirmation',/DRIVER_PAY_ADVANCE_CONFIRMATION_REQUIRED/);
const [paymentA,paymentB]=await Promise.all([rpc('driver_pay_record_payment',admin.token,paymentReq),rpc('driver_pay_record_payment',superAdmin.token,paymentReq)]);
const payment=ok(paymentA,'record partial payment');assert.equal(payment.id,ok(paymentB,'payment retry').id);checked('concurrent transfer recording and allocation is idempotent');
denied(await rpc('driver_pay_record_payment',admin.token,{...paymentReq,p_request_id:randomUUID(),p_bank_reference:paymentReq.p_bank_reference.toUpperCase()}),'duplicate bank reference blocked',/DRIVER_PAY_BANK_REFERENCE_DUPLICATE/);
const listLocked=async()=>ok(await rpc('driver_pay_list_locked_settlements',admin.token,read),'locked list').find(s=>s.id===settlement.id);
assert.equal((await listLocked()).due_minor,'789');checked('partial payment balance exact');
const statementReq={p_org_id:orgA,p_settlement_id:settlement.id,p_request_id:randomUUID()};
denied(await rpc('driver_pay_issue_statement',driverUser.token,statementReq),'driver cannot issue statement',/DRIVER_PAY_ADMIN_ONLY/);
const statement=ok(await rpc('driver_pay_issue_statement',admin.token,statementReq),'private statement');
assert.equal(statement.payload.summary.due_minor,'789');assert.ok(!/planned_miles|odometer|bank_reference|source_manifest/.test(JSON.stringify(statement.payload)));checked('statement whitelist and partial balance');
assert.equal(statement.id,ok(await rpc('driver_pay_issue_statement',superAdmin.token,statementReq),'exact statement retry').id);checked('statement snapshot idempotent');
// Batch 03: permission-checked review and private statement delivery endpoints.
const statusScope={p_org_id:orgA,p_settlement_id:settlement.id};
const finalScope={...read,p_last_service_date:dates.previous};
for(const [label,user,pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
 for(const [name,args] of [['driver_pay_review_inbox',{p_org_id:orgA}],['driver_pay_list_automation',{p_org_id:orgA}],['driver_pay_review_final_settlement',finalScope],['driver_pay_profitability',jobArgs],['driver_pay_statement_delivery_status',statusScope]]) {
  denied(await rpc(name,user.token,args),label+' '+name+' denied',pattern);
 }
}
const cfg={...read,p_enabled:true,p_cycle:'weekly',p_first_starts_on:dates.previous,p_overdue_days:7,p_reason:'Synthetic pilot',p_request_id:randomUUID()};
denied(await rpc('driver_pay_configure_automation',admin.token,cfg),'admin cannot configure automation',/PERMISSION_DENIED|SUPER_ADMIN_ONLY/);
assert.equal(ok(await rpc('driver_pay_configure_automation',superAdmin.token,cfg),'opt-in synthetic pilot').enabled,true);
assert.equal(ok(await rpc('driver_pay_list_automation',admin.token,{p_org_id:orgA}),'schedule list')[0].enabled,true);
assert.equal(ok(await rpc('driver_pay_configure_automation',superAdmin.token,{...cfg,p_enabled:false,p_request_id:randomUUID()}),'pause synthetic pilot').enabled,false);
checked('super admin controls opt-in and pause');
assert.ok(Array.isArray(ok(await rpc('driver_pay_review_inbox',admin.token,{p_org_id:orgA}),'review inbox')));checked('staff inbox accessible');
const report=ok(await rpc('driver_pay_profitability',admin.token,jobArgs),'job contribution');
assert.equal(report.currency,'GBP');assert.equal(report.totals.jobs,1);assert.ok(report.lines.every(x=>x.job_id===job));checked('scoped operational contribution');
const deliveryStatus=ok(await rpc('driver_pay_statement_delivery_status',admin.token,statusScope),'private delivery status');
assert.equal(deliveryStatus.account_email,driverUser.email);assert.equal(deliveryStatus.verified_recipient,null);assert.equal(deliveryStatus.files[0].archived,false);checked('unarchived statement and unverified recipient');
const verify={...read,p_email:driverUser.email,p_verified:true,p_reference:'Synthetic verification only',p_reason:'HTTP test',p_request_id:randomUUID()};
denied(await rpc('driver_pay_verify_statement_recipient',admin.token,{...verify,p_email:'wrong@example.com'}),'wrong statement recipient rejected',/DRIVER_PAY_RECIPIENT_DOES_NOT_MATCH_DRIVER_ACCOUNT/);
const recipient=ok(await rpc('driver_pay_verify_statement_recipient',admin.token,verify),'verify synthetic recipient');
assert.equal(recipient.email,driverUser.email);checked('verified matching recipient');
denied(await rpc('driver_pay_request_statement_delivery',admin.token,{p_org_id:orgA,p_statement_id:statement.id,p_recipient_id:recipient.id,p_reason:'Synthetic only',p_request_id:randomUUID()}),'send without archived PDF denied',/DRIVER_PAY_STATEMENT_PDF_NOT_ARCHIVED/);
denied(await rpc('driver_pay_archive_statement_pdf',admin.token,{p_org_id:orgA,p_statement_id:statement.id,p_actor:admin.id,p_payload_hash:'0'.repeat(64),p_pdf_base64:'AAAA'}),'direct archive denied to authenticated caller',/permission denied/i);
assert.equal(ok(await rpc('driver_pay_verify_statement_recipient',admin.token,{...verify,p_email:null,p_verified:false,p_request_id:randomUUID()}),'revoke recipient').verified,false);checked('mailbox revocation recorded');
sql(`UPDATE public.expenses SET amount=19.99 WHERE id=${uuid(expenseId)};`);
const heldLock=await listLocked();assert.equal(heldLock.has_hold,true);checked('changed reimbursement holds original locked source');
denied(await rpc('driver_pay_record_payment',admin.token,{...paymentReq,p_amount_minor:'789',p_allocations:[{settlement_id:settlement.id,amount_minor:'789'}],p_request_id:randomUUID(),p_bank_reference:'Held '+run}),'held settlement cannot receive payment allocation',/DRIVER_PAY_SETTLEMENT_SOURCE_HELD/);
const correctionScope={p_org_id:orgA,p_line_id:heldLock.lines[0].id};
const correction=ok(await rpc('driver_pay_review_correction',admin.token,correctionScope),'correction preview');
assert.equal(correction.reduction_minor,'789');assert.equal(correction.credit_minor,'1000');
const correctionReq={...correctionScope,p_fingerprint:correction.fingerprint,p_review_reference:'Synthetic changed receipt',p_reason:'Verified full reversal',p_request_id:randomUUID()};
const [corA,corB]=await Promise.all([rpc('driver_pay_approve_correction',admin.token,correctionReq),rpc('driver_pay_approve_correction',superAdmin.token,correctionReq)]);
assert.equal(ok(corA,'correction').id,ok(corB,'correction retry').id);assert.equal((await listLocked()).due_minor,'0');checked('concurrent correction reduces unpaid and carries paid portion');
const credit=ok(await rpc('driver_pay_list_credits',superAdmin.token,read),'credit list');assert.equal(credit[0].remaining_minor,'1000');checked('paid portion available for future credit');
const finance=ok(await rpc('driver_pay_finance_export',admin.token,{p_org_id:orgA,p_from:dates.today,p_to:dates.today}),'account totals');
assert.ok(!JSON.stringify(finance).includes(driver));assert.equal(finance.rows.find(r=>r.basis==='cash_date').gross_minor,'1000');checked('export aggregates cash without driver identifier');
const balances=ok(await rpc('driver_pay_reconcile_finance',admin.token,read),'reconciliation');assert.equal(balances[0].difference_minor,'0');assert.equal(balances[0].available_credit_minor,'1000');checked('obligation, external cash and remaining credit reconcile');
// Batch 04: private account mappings, immutable closed-month packages, and
// reviewed reversal of a consumed advance with real bearer token requests.
const mappingCodes={driver_remuneration:'0050',driver_expense_reimbursements:'0051',verified_opening_balance:'2101',external_driver_transfers:'1200'};
const mappingReq={p_org_id:orgA,p_destination:'xero',p_codes:mappingCodes,p_verified_reference:'Synthetic accountant',p_reason:'Verified synthetic mapping',p_request_id:randomUUID()};
const newAdvanceScope={p_org_id:orgA,p_payment_id:payment.id,p_reversed_on:dates.today};
for(const [label,user,pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
 for(const [name,args] of [['driver_pay_current_accounting_map',{p_org_id:orgA}],['driver_pay_list_accounting_packages',{p_org_id:orgA}],['driver_pay_review_advance_reversal',newAdvanceScope]]) {
  denied(await rpc(name,user.token,args),label+' '+name+' denied',pattern);
 }
}
assert.equal(ok(await rpc('driver_pay_current_accounting_map',admin.token,{p_org_id:orgA}),'mapping absent'),null);
denied(await rpc('driver_pay_configure_accounting_map',admin.token,mappingReq),'admin cannot configure accounting mapping',/PERMISSION_DENIED|SUPER_ADMIN_ONLY/);
const configured=ok(await rpc('driver_pay_configure_accounting_map',superAdmin.token,mappingReq),'configure synthetic mapping');
assert.equal(ok(await rpc('driver_pay_current_accounting_map',admin.token,{p_org_id:orgA}),'read mapping').codes.driver_remuneration,'0050');checked('accountant-approved mapping retains leading zeros');
assert.equal(ok(await rpc('driver_pay_configure_accounting_map',superAdmin.token,mappingReq),'mapping retry').id,configured.id);checked('mapping exact retry');
// Closed-month package may be empty if fixture accounting activity was all today.
const monthEnd=sql("select date_trunc('month',now() AT TIME ZONE 'Europe/London')::date;");
const closeScope={p_org_id:orgA,p_ends_before:monthEnd};
const closeReview=ok(await rpc('driver_pay_review_finance_close',superAdmin.token,closeScope),'review past month');
const close=ok(await rpc('driver_pay_close_finance_period',superAdmin.token,{...closeScope,p_fingerprint:closeReview.fingerprint,p_reason:'Synthetic reconciled month',p_request_id:randomUUID()}),'close past month');
const pkgScope={p_org_id:orgA,p_finance_close_id:close.id};
const pkgReview=ok(await rpc('driver_pay_review_accounting_package',admin.token,pkgScope),'accounting package review');
denied(await rpc('driver_pay_issue_accounting_package',admin.token,{...pkgScope,p_fingerprint:'0'.repeat(64),p_reason:'Test stale review',p_request_id:randomUUID()}),'forged accounting fingerprint rejected',/DRIVER_PAY_ACCOUNTING_REVIEW_CHANGED/);
const issueReq={...pkgScope,p_fingerprint:pkgReview.fingerprint,p_reason:'Synthetic reviewed month',p_request_id:randomUUID()};
const [pkgA,pkgB]=await Promise.all([rpc('driver_pay_issue_accounting_package',admin.token,issueReq),rpc('driver_pay_issue_accounting_package',superAdmin.token,issueReq)]);
const pkg=ok(pkgA,'issue package');assert.equal(pkg.id,ok(pkgB,'issue package retry').id);checked('concurrent exact package retry produces one package');
denied(await rpc('driver_pay_review_accounting_package',admin.token,pkgScope),'second accounting package blocked',/DRIVER_PAY_ACCOUNTING_PACKAGE_ALREADY_ISSUED/);
const handoff={p_org_id:orgA,p_package_id:pkg.id,p_handed_off_on:dates.today,p_external_reference:'SYNTH-HANDOFF-'+run,p_reason:'Verified synthetic handoff',p_request_id:randomUUID()};
const hand=ok(await rpc('driver_pay_confirm_accounting_handoff',admin.token,handoff),'record synthetic handoff');
assert.equal(hand.id,ok(await rpc('driver_pay_confirm_accounting_handoff',admin.token,handoff),'handoff retry').id);checked('handoff confirmation exact retry');
denied(await rpc('driver_pay_confirm_accounting_handoff',admin.token,{...handoff,p_request_id:randomUUID()}),'duplicate handoff rejected',/DRIVER_PAY_ACCOUNTING_HANDOFF_DUPLICATE/);
// Create a fresh approved reimbursement after the earlier correction, and
// allocate a new advance and the prior balancing credit to that obligation.
const advanceReq={...paymentReq,p_amount_minor:'500',p_allocations:[],p_confirm_credit:true,p_bank_reference:'Advance '+run,p_request_id:randomUUID()};
const advance=ok(await rpc('driver_pay_record_payment',admin.token,advanceReq),'synthetic advance');
const exp2=randomUUID(), receipt2=randomUUID();
sql(`INSERT INTO public.expenses(id,job_id,org_id,date,amount,currency,category,run_id,ownership_source,funded_by,claimant_driver_profile_id,incurred_by_driver_profile_id)
VALUES(${uuid(exp2)},${uuid(job)},${uuid(orgA)},current_date,16,'GBP','fuel',${uuid(jobRun)},'admin_on_behalf','driver_personal',${uuid(driver)},${uuid(driver)});
INSERT INTO public.expense_receipts(id,expense_id,url,backend,backend_ref) VALUES(${uuid(receipt2)},${uuid(exp2)},'synthetic://receipt-two','supabase','synthetic-receipt-two');`);
const exp2Scope={p_org_id:orgA,p_expense_id:exp2,p_segment_id:segs[0].id};
const exp2Review=ok(await rpc('driver_pay_review_expense',admin.token,exp2Scope),'review new reimbursement');
const exp2Approved=ok(await rpc('driver_pay_approve_expense',admin.token,{...exp2Scope,p_fingerprint:exp2Review.fingerprint,p_review_reference:'Second receipt',p_reason:'Verified synthetic expense',p_request_id:randomUUID()}),'approve new reimbursement');
const lock2Scope={p_org_id:orgA,p_approval_id:exp2Approved.id};
const lock2Review=ok(await rpc('driver_pay_review_urgent_reimbursement',admin.token,lock2Scope),'new reimbursement lock review');
const lock2=ok(await rpc('driver_pay_approve_urgent_reimbursement',admin.token,{...lock2Scope,p_fingerprint:lock2Review.fingerprint,p_reason:'Synthetic approved reimbursement',p_request_id:randomUUID()}),'new reimbursement lock');
assert.equal(lock2.due_minor,'100');
const advScope={p_org_id:orgA,p_payment_id:advance.id,p_reversed_on:dates.today};
const advReview=ok(await rpc('driver_pay_review_advance_reversal',admin.token,advScope),'advance reversal review');
assert.equal(advReview.blocked,false);assert.equal(advReview.credit_reopened_minor,'500');assert.equal(advReview.impacts[0].due_after_minor,'600');
const advReq={...advScope,p_fingerprint:advReview.fingerprint,p_bank_reference:'Reversed advance '+run,p_reason:'Synthetic verified reversal',p_request_id:randomUUID()};
const [advA,advB]=await Promise.all([rpc('driver_pay_approve_advance_reversal',admin.token,advReq),rpc('driver_pay_approve_advance_reversal',superAdmin.token,advReq)]);
assert.equal(ok(advA,'reviewed reversal').reversal.id,ok(advB,'reviewed reversal retry').reversal.id);checked('concurrent reviewed advance reversal recorded exactly once');
const afterAdv=ok(await rpc('driver_pay_reconcile_finance',admin.token,read),'reconcile reopened obligation');
assert.equal(afterAdv[0].difference_minor,'0');assert.equal(afterAdv[0].outstanding_minor,'600');checked('consumed advance reversal reopens exact balance');
// Batch 05: partial corrections, split-leg checks, finance alerts and the off switch over real Auth/PostgREST.
const lock2Line=(await listLocked2()).lines[0];
async function listLocked2(){return ok(await rpc('driver_pay_list_locked_settlements',admin.token,read),'locked list').find(s=>s.id===lock2.id);}
const partialScope={p_org_id:orgA,p_line_id:lock2Line.id,p_corrected_net_minor:String(BigInt(lock2Line.net_minor)/2n),p_corrected_vat_minor:'0'};
const alertRange={p_org_id:orgA,p_from:dates.today,p_to:dates.today};
for(const [label,user,pattern] of [['driver',driverUser,/DRIVER_PAY_ADMIN_ONLY/],['customer',customer,/DRIVER_PAY_ADMIN_ONLY/],['suspended',suspended,/ACTOR_NOT_ACTIVE/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/]]) {
 denied(await rpc('driver_pay_review_partial_correction',user.token,partialScope),label+' partial correction review denied',pattern);
 denied(await rpc('driver_pay_list_correction_details',user.token,{p_org_id:orgA,p_settlement_id:lock2.id}),label+' correction details denied',pattern);
 denied(await rpc('driver_pay_list_split_legs',user.token,{p_org_id:orgA,p_job_id:job}),label+' split legs denied',pattern);
 denied(await rpc('driver_pay_finance_alerts',user.token,alertRange),label+' finance alerts denied',label==='other org'?/PERMISSION_DENIED: driver_pay.alerts.view/:pattern);
}
denied(await rpc('driver_pay_finance_alerts',admin.token,alertRange),'admin cannot read super-admin finance alerts',/PERMISSION_DENIED: driver_pay.alerts.view/);
denied(await rpc('driver_pay_finance_alerts',superAdmin.token,{...alertRange,p_from:'2020-01-01'}),'alert range over 366 days refused',/DRIVER_PAY_INVALID_ALERT_RANGE/);
const alertsBefore=ok(await rpc('driver_pay_finance_alerts',superAdmin.token,alertRange),'super-admin finance alerts');
assert.ok(Array.isArray(alertsBefore));assert.ok(alertsBefore.some(a=>a.code==='payment_reversed'&&a.severity==='high'));checked('super admin sees computed finance alerts');
denied(await rpc('driver_pay_review_partial_correction',admin.token,partialScope),'unverified manual correction refused',/DRIVER_PAY_CORRECTION_AMOUNT_NOT_VERIFIED/);
sql(`UPDATE public.expenses SET amount=8 WHERE id=${uuid(exp2)};`);
const beforeEvidenceChange=ok(await rpc('driver_pay_review_partial_correction',admin.token,partialScope),'review recalculated receipt');
sql(`UPDATE public.expense_receipts SET backend_ref='synthetic-receipt-two-revised' WHERE id=${uuid(receipt2)};`);
const partialReview=ok(await rpc('driver_pay_review_partial_correction',admin.token,partialScope),'partial correction review');
assert.notEqual(beforeEvidenceChange.fingerprint,partialReview.fingerprint);checked('receipt evidence bound into correction review');
assert.equal(partialReview.correction_kind,'partial');assert.equal(lock2Line.vat_minor,'0');assert.equal(partialReview.gross_minor,String(BigInt(partialScope.p_corrected_net_minor)-BigInt(lock2Line.gross_minor)));assert.equal(BigInt(partialReview.reduction_minor)+BigInt(partialReview.credit_minor),-BigInt(partialReview.gross_minor));checked('partial correction reviewed as exact difference');
const partialReq={...partialScope,p_fingerprint:partialReview.fingerprint,p_evidence_reference:'Corrected synthetic receipt',p_review_reference:'Synthetic finance review',p_reason:'Receipt overstated',p_request_id:randomUUID()};
denied(await rpc('driver_pay_approve_partial_correction',admin.token,{...partialReq,p_fingerprint:beforeEvidenceChange.fingerprint}),'changed receipt evidence refused',/DRIVER_PAY_CORRECTION_REVIEW_CHANGED/);
denied(await rpc('driver_pay_approve_partial_correction',admin.token,{...partialReq,p_fingerprint:'0'.repeat(64)}),'forged partial correction fingerprint rejected',/DRIVER_PAY_CORRECTION_REVIEW_CHANGED/);
denied(await rpc('driver_pay_approve_partial_correction',driverUser.token,partialReq),'driver cannot approve partial correction',/DRIVER_PAY_ADMIN_ONLY/);
const [partialA,partialB]=await Promise.all([rpc('driver_pay_approve_partial_correction',admin.token,partialReq),rpc('driver_pay_approve_partial_correction',superAdmin.token,partialReq)]);
assert.equal(ok(partialA,'approve partial').id,ok(partialB,'approve partial retry').id);checked('concurrent partial correction recorded exactly once');
denied(await rpc('driver_pay_approve_partial_correction',admin.token,{...partialReq,p_reason:'Changed'}),'changed partial correction retry conflicts',/DRIVER_PAY_REQUEST_CONFLICT/);
denied(await rpc('driver_pay_review_partial_correction',admin.token,{...partialScope,p_corrected_net_minor:'1'}),'second correction of same item refused',/DRIVER_PAY_LINE_ALREADY_CORRECTED/);
const details=ok(await rpc('driver_pay_list_correction_details',admin.token,{p_org_id:orgA,p_settlement_id:lock2.id}),'correction details');
assert.equal(details.length,1);assert.equal(details[0].correction_kind,'partial');assert.equal(details[0].corrected_gross_minor,partialScope.p_corrected_net_minor);checked('correction history shows type and corrected amount');
const afterPartial=ok(await rpc('driver_pay_reconcile_finance',admin.token,read),'reconcile after partial correction');
assert.equal(afterPartial[0].difference_minor,'0');assert.equal(BigInt(afterAdv[0].outstanding_minor)-BigInt(afterPartial[0].outstanding_minor),BigInt(partialReview.reduction_minor));assert.equal(BigInt(afterPartial[0].available_credit_minor)-BigInt(afterAdv[0].available_credit_minor),BigInt(partialReview.credit_minor));checked('partial correction moves balances exactly as reviewed');
sql(`UPDATE public.expenses SET amount=11 WHERE id=${uuid(exp2)};`);
assert.equal((await listLocked2()).has_hold,true);checked('subsequent expense edit holds corrected settlement');
// A generated credit must not be silently used for another lock after the source changes.
assert.throws(()=>sql(`SELECT * FROM driver_pay.available_credits(${uuid(orgA)},${uuid(driver)},'GBP',2);`),/DRIVER_PAY_CORRECTION_CREDIT_HELD/);
checked('stale correction credit cannot fund a new obligation');

const legs=ok(await rpc('driver_pay_list_split_legs',admin.token,{p_org_id:orgA,p_job_id:job}),'list split legs');
assert.ok(legs.length>=1&&legs.every(l=>l.status==='not_split'));checked('single-leg job reports not split');
denied(await rpc('driver_pay_verify_split_leg',superAdmin.token,{p_org_id:orgA,p_segment_id:legs[0].segment_id,p_proof_id:randomUUID(),p_confirmed_road_miles:'1',p_outcome:'verified',p_route_evidence_reference:'Synthetic map',p_reason:'Check',p_request_id:randomUUID()}),'single leg cannot be split-verified',/DRIVER_PAY_NOT_A_SPLIT_LEG/);
sql(`UPDATE public.app_settings SET value='false'::jsonb WHERE key='DRIVER_PAY_ENABLED';`);
denied(await rpc('driver_pay_list_locked_settlements',superAdmin.token,read),'switched-off module refuses staff reads',/DRIVER_PAY_FEATURE_DISABLED/);
denied(await rpc('driver_pay_finance_alerts',superAdmin.token,alertRange),'switched-off module refuses alerts',/DRIVER_PAY_FEATURE_DISABLED/);
sql(`UPDATE public.app_settings SET value='true'::jsonb WHERE key='DRIVER_PAY_ENABLED';`);
ok(await rpc('driver_pay_list_locked_settlements',superAdmin.token,read),'switched back on');checked('switching back on restores access with records intact');
// Batch 06b: a separate driver with an hourly agreement and a real reviewed
// earning. The trusted disposable fixture creates the original lock only;
// both correction requests use real authenticated public RPCs.
const recalcUser=await identity('recalc-driver','driver',orgA);
const recalcDriver=randomUUID(), recalcJob=randomUUID(), recalcRun=randomUUID();
const recalcPickup=randomUUID(), recalcDelivery=randomUUID(), recalcDoc=randomUUID();
const recalcSettlement=randomUUID(), recalcLine=randomUUID();
sql(`INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(${uuid(recalcDriver)},${uuid(recalcUser.id)},${uuid(orgA)},'Synthetic correction driver');
INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
VALUES(${uuid(recalcJob)},${uuid(orgA)},${uuid(recalcDriver)},${uuid(recalcRun)},'RECALC','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',25,40,true);`);
ok(await rpc('driver_pay_activate_agreement_version',admin.token,{...activate,p_driver_profile_id:recalcDriver,
 p_rules:{...rules,components:[{kind:'hourly',rate:'10',unit:'hour'}]},p_request_id:randomUUID()}),'hourly correction agreement');
const recalcSeg=ok(await rpc('driver_pay_plan_job_segments',admin.token,{...plan,p_job_id:recalcJob,p_expected_run_id:recalcRun,p_request_id:randomUUID()}),'plan correction job')[0].id;
sql(`UPDATE public.jobs SET status='delivery_complete',job_date=current_date WHERE id=${uuid(recalcJob)};
INSERT INTO public.inspections(id,job_id,org_id,run_id,type,inspected_at,odometer,driver_signature_url,customer_signature_url)
VALUES(${uuid(recalcPickup)},${uuid(recalcJob)},${uuid(orgA)},${uuid(recalcRun)},'pickup',now(),1000,'synthetic/pickup-driver','synthetic/pickup-customer'),
(${uuid(recalcDelivery)},${uuid(recalcJob)},${uuid(orgA)},${uuid(recalcRun)},'delivery',now(),1025,'synthetic/delivery-driver','synthetic/delivery-customer');
INSERT INTO public.photos(job_id,org_id,run_id,inspection_id,type,url) VALUES
(${uuid(recalcJob)},${uuid(orgA)},${uuid(recalcRun)},${uuid(recalcPickup)},'pickup_front','synthetic/pickup.jpg'),
(${uuid(recalcJob)},${uuid(orgA)},${uuid(recalcRun)},${uuid(recalcDelivery)},'delivery_front','synthetic/delivery.jpg');
INSERT INTO public.evidence_items(id,job_id,org_id,run_id,stage,category,storage_path,captured_at)
VALUES(${uuid(recalcDoc)},${uuid(recalcJob)},${uuid(orgA)},${uuid(recalcRun)},'delivery','document','synthetic/timesheet.pdf',now());`);
const recalcEvidence=ok(await rpc('driver_pay_review_segment_evidence',admin.token,{p_org_id:orgA,p_segment_id:recalcSeg}),'hourly evidence');
const recalcWork=ok(await rpc('driver_pay_record_segment_work',admin.token,{...workArgs,p_segment_id:recalcSeg,p_evidence_fingerprint:recalcEvidence.fingerprint,
 p_approved_facts:{approved_hours:'2'},p_request_id:randomUUID()}),'record original hours');
const recalcEarning=ok(await rpc('driver_pay_approve_segment_evidence',admin.token,{...approval,p_work_record_id:recalcWork.id,p_evidence_fingerprint:recalcEvidence.fingerprint,p_request_id:randomUUID()}),'approve original hours').earning;
assert.equal(recalcEarning.gross_minor,'2000');
sql(`INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
VALUES(${uuid(orgA)},${uuid(recalcDriver)},current_date,'Synthetic cutoff','Test',${uuid(admin.id)},gen_random_uuid());
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
VALUES(${uuid(orgA)},${uuid(recalcDriver)},'GBP',2,0,current_date,'Synthetic opening','Test',gen_random_uuid(),${uuid(admin.id)});
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
VALUES(${uuid(recalcSettlement)},${uuid(orgA)},${uuid(recalcDriver)},'urgent_reimbursement','GBP',2,2000,0,2000,'{}','fixture','Test lock',gen_random_uuid(),${uuid(admin.id)});
INSERT INTO driver_pay.locked_settlement_lines(id,org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
VALUES(${uuid(recalcLine)},${uuid(orgA)},${uuid(recalcSettlement)},'earning',${uuid(recalcEarning.id)},'{}',2000,0,2000);`);
const recalcScope={p_org_id:orgA,p_line_id:recalcLine};
const proposalReq={...recalcScope,p_approved_facts:{approved_hours:'3'},p_document_id:recalcDoc,p_reason:'Timesheet correction',p_request_id:randomUUID()};
denied(await rpc('driver_pay_get_earning_correction',undefined,recalcScope),'anon recalculation review denied',/permission denied/i);
for(const [label,user,pattern] of [['driver',recalcUser,/DRIVER_PAY_ADMIN_ONLY/],['other org',otherAdmin,/DRIVER_PAY_ORGANISATION_NOT_FOUND/],['suspended',suspended,/ACTOR_NOT_ACTIVE/]]) {
 denied(await rpc('driver_pay_get_earning_correction',user.token,recalcScope),label+' recalculation review denied',pattern);
 denied(await rpc('driver_pay_propose_earning_correction',user.token,proposalReq),label+' recalculation proposal denied',pattern);
}
const proposal=ok(await rpc('driver_pay_propose_earning_correction',admin.token,proposalReq),'propose verified hours over HTTP');
assert.equal(proposal.proposal.is_own,true);assert.equal(proposal.preview.corrected.gross_minor,'3000');checked('server recalculates under original agreement');
const checkerReview=ok(await rpc('driver_pay_get_earning_correction',superAdmin.token,recalcScope),'independent HTTP review');
assert.equal(checkerReview.proposal.is_own,false);assert.equal(checkerReview.preview.fingerprint,proposal.preview.fingerprint);checked('independent admin sees exact saved review');
const recalcApprove={...recalcScope,p_corrected_net_minor:'3000',p_corrected_vat_minor:'0',p_fingerprint:checkerReview.preview.fingerprint,
 p_evidence_reference:recalcDoc,p_review_reference:'Timesheet checked',p_reason:'Verified hours',p_request_id:randomUUID()};
denied(await rpc('driver_pay_approve_partial_correction',admin.token,recalcApprove),'proposer cannot approve exact amount',/DRIVER_PAY_INDEPENDENT_CORRECTION_CHECK_REQUIRED/);
denied(await rpc('driver_pay_approve_partial_correction',superAdmin.token,{...recalcApprove,p_corrected_net_minor:'4000'}),'invented amount denied',/DRIVER_PAY_CORRECTION_AMOUNT_NOT_VERIFIED/);
const posted=ok(await rpc('driver_pay_approve_partial_correction',superAdmin.token,recalcApprove),'independent recalculation approval');
const retry=ok(await rpc('driver_pay_approve_partial_correction',superAdmin.token,recalcApprove),'independent exact retry');
assert.equal(posted.id,retry.id);assert.equal(posted.gross_delta,'1000');checked('verified HTTP correction posts only exact difference once');
// A pending replacement cannot invalidate the prior approved snapshot.
const nextProposal={...proposalReq,p_approved_facts:{approved_hours:'2.5'},p_request_id:randomUUID()};
const revision=ok(await rpc('driver_pay_propose_earning_correction',admin.token,nextProposal),'prepare a second correction');
assert.equal(revision.original_facts.approved_hours,'3');
assert.equal(revision.preview.original.gross_minor,'3000');
assert.equal(revision.preview.gross_minor,'-500');checked('revision uses last approved balance');
const pendingLocks=ok(await rpc('driver_pay_list_locked_settlements',admin.token,{p_org_id:orgA,p_driver_profile_id:recalcDriver}),'pending review lock states');
assert.ok(pendingLocks.every(s=>!s.has_hold));checked('pending review leaves approved evidence intact');
const revisedApproval={...recalcApprove,p_corrected_net_minor:'2500',p_request_id:randomUUID()};
denied(await rpc('driver_pay_approve_partial_correction',superAdmin.token,revisedApproval),'old fingerprint cannot approve revision',/CORRECTION_REVIEW_CHANGED/);
revisedApproval.p_fingerprint=revision.preview.fingerprint;
const revisions=await Promise.all([1,2].map(()=>rpc('driver_pay_approve_partial_correction',superAdmin.token,revisedApproval)));
assert.equal(ok(revisions[0],'second correction').id,ok(revisions[1],'second correction retry').id);
const revisionHistory=ok(await rpc('driver_pay_list_correction_details',admin.token,{p_org_id:orgA,p_settlement_id:recalcSettlement}),'revision history');
assert.deepEqual(revisionHistory.map(r=>[r.original_gross_minor,r.corrected_gross_minor]),[['2000','3000'],['3000','2500']]);
checked('concurrent exact retries preserve both historical amounts');
sql(`UPDATE public.evidence_items SET review_status='rejected' WHERE id=${uuid(recalcDoc)};`);
const recalcLocks=ok(await rpc('driver_pay_list_locked_settlements',admin.token,{p_org_id:orgA,p_driver_profile_id:recalcDriver}),'revised evidence lock states');
assert.equal(recalcLocks.length,2);assert.ok(recalcLocks.every(s=>s.has_hold));checked('stale evidence holds both original and additional obligations');

// ===== End-to-end revision scenarios (synthetic, org B) =====
// Proposer: org B admin. Independent approver: super admin. Fresh driver per scenario.
const E = { proposer: otherAdmin, approver: superAdmin, org: orgB };
async function hourlyLocked(label, hours) {
  const user = await identity('e2e-' + label, 'driver', E.org);
  const drv = randomUUID(), jb = randomUUID(), rn = randomUUID(), pu = randomUUID(), dl = randomUUID(), doc = randomUUID(), st = randomUUID(), ln = randomUUID();
  sql(`INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(${uuid(drv)},${uuid(user.id)},${uuid(E.org)},'E2E ${label}');
INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
VALUES(${uuid(jb)},${uuid(E.org)},${uuid(drv)},${uuid(rn)},'E2E${label.slice(0, 4).toUpperCase()}','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',25,40,true);`);
  ok(await rpc('driver_pay_activate_agreement_version', E.proposer.token, { ...activate, p_org_id: E.org, p_driver_profile_id: drv,
    p_rules: { ...rules, components: [{ kind: 'hourly', rate: '10', unit: 'hour' }] }, p_request_id: randomUUID() }), label + ' agreement');
  const seg = ok(await rpc('driver_pay_plan_job_segments', E.proposer.token, { ...plan, p_org_id: E.org, p_job_id: jb, p_expected_run_id: rn, p_request_id: randomUUID() }), label + ' plan')[0].id;
  sql(`UPDATE public.jobs SET status='delivery_complete',job_date=current_date WHERE id=${uuid(jb)};
INSERT INTO public.inspections(id,job_id,org_id,run_id,type,inspected_at,odometer,driver_signature_url,customer_signature_url)
VALUES(${uuid(pu)},${uuid(jb)},${uuid(E.org)},${uuid(rn)},'pickup',now(),1000,'s/pd','s/pc'),(${uuid(dl)},${uuid(jb)},${uuid(E.org)},${uuid(rn)},'delivery',now(),1025,'s/dd','s/dc');
INSERT INTO public.photos(job_id,org_id,run_id,inspection_id,type,url) VALUES(${uuid(jb)},${uuid(E.org)},${uuid(rn)},${uuid(pu)},'pickup_front','s/p.jpg'),(${uuid(jb)},${uuid(E.org)},${uuid(rn)},${uuid(dl)},'delivery_front','s/d.jpg');
INSERT INTO public.evidence_items(id,job_id,org_id,run_id,stage,category,storage_path,captured_at) VALUES(${uuid(doc)},${uuid(jb)},${uuid(E.org)},${uuid(rn)},'delivery','document','s/timesheet.pdf',now());`);
  const ev = ok(await rpc('driver_pay_review_segment_evidence', E.proposer.token, { p_org_id: E.org, p_segment_id: seg }), label + ' evidence');
  const wk = ok(await rpc('driver_pay_record_segment_work', E.proposer.token, { ...workArgs, p_org_id: E.org, p_segment_id: seg, p_evidence_fingerprint: ev.fingerprint,
    p_approved_facts: { approved_hours: String(hours) }, p_request_id: randomUUID() }), label + ' work');
  const earn = ok(await rpc('driver_pay_approve_segment_evidence', E.proposer.token, { ...approval, p_org_id: E.org, p_work_record_id: wk.id, p_evidence_fingerprint: ev.fingerprint, p_request_id: randomUUID() }), label + ' approve').earning;
  const g = String(hours * 1000);
  assert.equal(earn.gross_minor, g);
  sql(`INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id) VALUES(${uuid(E.org)},${uuid(drv)},current_date,'E2E cutoff','Test',${uuid(E.proposer.id)},gen_random_uuid());
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by) VALUES(${uuid(E.org)},${uuid(drv)},'GBP',2,0,current_date,'E2E opening','Test',gen_random_uuid(),${uuid(E.proposer.id)});
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by) VALUES(${uuid(st)},${uuid(E.org)},${uuid(drv)},'urgent_reimbursement','GBP',2,${g},0,${g},'{}','fixture','E2E lock',gen_random_uuid(),${uuid(E.proposer.id)});
INSERT INTO driver_pay.locked_settlement_lines(id,org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor) VALUES(${uuid(ln)},${uuid(E.org)},${uuid(st)},'earning',${uuid(earn.id)},'{}',${g},0,${g});`);
  return { drv, doc, st, ln, scope: { p_org_id: E.org, p_line_id: ln } };
}
async function revise(f, hours, label) {
  const prop = ok(await rpc('driver_pay_propose_earning_correction', E.proposer.token, { ...f.scope, p_approved_facts: { approved_hours: String(hours) }, p_document_id: f.doc, p_reason: 'E2E ' + label, p_request_id: randomUUID() }), label + ' propose');
  const rev = ok(await rpc('driver_pay_get_earning_correction', E.approver.token, f.scope), label + ' independent review');
  assert.equal(rev.preview.fingerprint, prop.preview.fingerprint);
  return { ...f.scope, p_corrected_net_minor: rev.preview.corrected.net_minor, p_corrected_vat_minor: rev.preview.corrected.vat_minor, p_fingerprint: rev.preview.fingerprint,
    p_evidence_reference: f.doc, p_review_reference: 'E2E checked', p_reason: 'E2E ' + label, p_request_id: randomUUID(), _preview: rev.preview };
}
const strip = ({ _preview, ...r }) => r;
async function recon(f, label) {
  const r = ok(await rpc('driver_pay_reconcile_finance', E.approver.token, { p_org_id: E.org, p_driver_profile_id: f.drv }), label + ' reconcile');
  assert.equal(r.length, 1); assert.equal(r[0].difference_minor, '0', label + ' ledger equation');
  return r[0];
}
const locks = async (f) => ok(await rpc('driver_pay_list_locked_settlements', E.approver.token, { p_org_id: E.org, p_driver_profile_id: f.drv }), 'locks');
const credits = async (f) => ok(await rpc('driver_pay_list_credits', E.approver.token, { p_org_id: E.org, p_driver_profile_id: f.drv }), 'credits');

// S1 — up/down/up revisions on an UNPAID line: final position equals final entitlement, ledger reconciles each step.
{
  const f = await hourlyLocked('s1', 2);
  let r = await recon(f, 'S1 start'); assert.equal(r.outstanding_minor, '2000');
  for (const [h, want] of [[3, '3000'], [2.5, '2500'], [4, '4000'], [1, '1000']]) {
    const a = await revise(f, h, 'S1 ' + h + 'h');
    ok(await rpc('driver_pay_approve_partial_correction', E.approver.token, strip(a)), 'S1 approve ' + h);
    r = await recon(f, 'S1 after ' + h);
    const net = BigInt(r.outstanding_minor) - BigInt(r.available_credit_minor);
    assert.equal(net.toString(), want, `S1 net payable after revising to ${h}h`);
    assert.equal(r.cash_minor, '0');
  }
  const hist = ok(await rpc('driver_pay_list_correction_details', E.approver.token, { p_org_id: E.org, p_settlement_id: f.st }), 'S1 history');
  assert.deepEqual(hist.map(x => [x.original_gross_minor, x.corrected_gross_minor]), [['2000', '3000'], ['3000', '2500'], ['2500', '4000'], ['4000', '1000']]);
  checked('S1 four successive revisions: net payable tracks final entitlement, full history kept, ledger reconciles each step');
}
// S2 — revision AFTER the line was paid in full: overpayment becomes a credit, not a negative due.
{
  const f = await hourlyLocked('s2', 2);
  ok(await rpc('driver_pay_record_payment', E.approver.token, { p_org_id: E.org, p_driver_profile_id: f.drv, p_currency: 'GBP', p_currency_exponent: 2, p_amount_minor: '2000', p_paid_on: dates.today,
    p_bank_reference: 'E2E S2 ' + run, p_allocations: [{ settlement_id: f.st, amount_minor: '2000' }], p_confirm_credit: false, p_confirm_similar: false, p_reason: 'E2E paid', p_request_id: randomUUID() }), 'S2 pay');
  let a = await revise(f, 3, 'S2 up');
  ok(await rpc('driver_pay_approve_partial_correction', E.approver.token, strip(a)), 'S2 +1h');
  let r = await recon(f, 'S2 after up'); assert.equal(r.outstanding_minor, '1000'); assert.equal(r.available_credit_minor, '0');
  a = await revise(f, 1, 'S2 down');
  ok(await rpc('driver_pay_approve_partial_correction', E.approver.token, strip(a)), 'S2 to 1h');
  r = await recon(f, 'S2 after down');
  const net = BigInt(r.outstanding_minor) - BigInt(r.available_credit_minor);
  assert.equal(net.toString(), '-1000', 'S2 driver owes £10 net after being paid £20 for 1h');
  assert.equal(r.outstanding_minor, '0', 'S2 06f: the +1h obligation is netted by the later credit');
  assert.equal(r.available_credit_minor, '1000', 'S2 06f: only the true overpayment remains as credit');
  const open = (await locks(f)).filter(s => BigInt(s.due_minor) !== 0n);
  assert.equal(open.length, 0, 'S2 06f: nothing left to pay in cash');
  const obligation = (await locks(f)).find(s => s.id !== f.st);
  if (obligation) denied(await rpc('driver_pay_record_payment', E.approver.token, { p_org_id: E.org, p_driver_profile_id: f.drv, p_currency: 'GBP', p_currency_exponent: 2, p_amount_minor: '1000', p_paid_on: dates.today,
    p_bank_reference: 'E2E S2 probe ' + run, p_allocations: [{ settlement_id: obligation.id, amount_minor: '1000' }], p_confirm_credit: false, p_confirm_similar: false, p_reason: 'E2E probe', p_request_id: randomUUID() }), 'S2 06f: cash against a credit-settled obligation refused');
  assert.equal((await recon(f, 'S2 after probe')).cash_minor, '2000');
  checked('S2 paid line revised up then down: credit nets the obligation, no cash overpayment possible, ledger reconciles');
}
// S3 — two DIFFERENT approval requests racing on one reviewed revision: exactly one posts.
{
  const f = await hourlyLocked('s3', 2);
  const a = await revise(f, 3, 'S3');
  const [x, y] = await Promise.all([1, 2].map(() => rpc('driver_pay_approve_partial_correction', E.approver.token, { ...strip(a), p_request_id: randomUUID() })));
  const okCount = [x, y].filter(z => z.status >= 200 && z.status < 300).length;
  assert.equal(okCount, 1, 'S3 exactly one racing approval succeeds: got ' + JSON.stringify([x.status, x.body?.message, y.status, y.body?.message]));
  assert.equal(sql(`select count(*) from driver_pay.settlement_corrections where line_id=${uuid(f.ln)};`), '1');
  await recon(f, 'S3');
  checked('S3 racing approvals with different request ids: one correction posted, other refused');
}
// S4 — 06f: a revised line can be taken to zero through the verified, independent path; zero is final.
{
  const f = await hourlyLocked('s4', 2);
  const a = await revise(f, 3, 'S4');
  ok(await rpc('driver_pay_approve_partial_correction', E.approver.token, strip(a)), 'S4 +1h');
  denied(await rpc('driver_pay_review_correction', E.approver.token, f.scope), 'S4 full reversal of a revised line refused', /LINE_ALREADY_CORRECTED/);
  const z = await revise(f, 0, 'S4 zero');
  assert.equal(z.p_corrected_net_minor, '0');
  denied(await rpc('driver_pay_approve_partial_correction', E.proposer.token, strip(z)), 'S4 zero still needs independent approval', /INDEPENDENT_CORRECTION_CHECK_REQUIRED/);
  ok(await rpc('driver_pay_approve_partial_correction', E.approver.token, strip(z)), 'S4 zero approved');
  const r = await recon(f, 'S4 zero');
  assert.equal(r.outstanding_minor, '0'); assert.equal(r.available_credit_minor, '0'); assert.equal(r.cash_minor, '0');
  denied(await rpc('driver_pay_propose_earning_correction', E.proposer.token, { ...f.scope, p_approved_facts: { approved_hours: '2' }, p_document_id: f.doc, p_reason: 'E2E reinstate', p_request_id: randomUUID() }),
    'S4 zeroed entitlement cannot be reinstated', /ENTITLEMENT_REVERSED/);
  const hist = ok(await rpc('driver_pay_list_correction_details', E.approver.token, { p_org_id: E.org, p_settlement_id: f.st }), 'S4 history');
  assert.deepEqual(hist.map(x => x.corrected_gross_minor), ['3000', '0']);
  checked('S4 revised line zeroed via verified independent approval; zero is final; history kept; reconciles');
}
// S5 — same admin cannot both propose and approve a later revision; cross-org admin cannot touch it.
{
  const f = await hourlyLocked('s5', 2);
  const a = await revise(f, 3, 'S5');
  denied(await rpc('driver_pay_approve_partial_correction', E.proposer.token, strip(a)), 'S5 proposer self-approval refused', /INDEPENDENT_CORRECTION_CHECK_REQUIRED/);
  denied(await rpc('driver_pay_approve_partial_correction', admin.token, strip(a)), 'S5 other-org admin refused', /ORGANISATION_NOT_FOUND/);
  denied(await rpc('driver_pay_get_earning_correction', admin.token, f.scope), 'S5 other-org read refused', /ORGANISATION_NOT_FOUND/);
  assert.equal(sql(`select count(*) from driver_pay.settlement_corrections where line_id=${uuid(f.ln)};`), '0');
}
// S6 — approval with stale review after evidence document is replaced/rejected.
{
  const f = await hourlyLocked('s6', 2);
  const a = await revise(f, 3, 'S6');
  sql(`UPDATE public.evidence_items SET review_status='rejected' WHERE id=${uuid(f.doc)};`);
  denied(await rpc('driver_pay_approve_partial_correction', E.approver.token, strip(a)), 'S6 rejected evidence blocks approval');
  assert.equal(sql(`select count(*) from driver_pay.settlement_corrections where line_id=${uuid(f.ln)};`), '0');
  await recon(f, 'S6');
}
// Global: every org B driver reconciles.
for (const r of ok(await rpc('driver_pay_reconcile_finance', E.approver.token, { p_org_id: E.org }), 'org B reconcile')) assert.equal(r.difference_minor, '0');
checked('all org B drivers reconcile after scenarios');
// ===== end revision scenarios =====

for (const name of ['agreements','agreement_versions','job_segments','segment_assignments','audit_events','work_records','evidence_approvals','earning_events','settlement_cutoffs','settlement_periods','settlement_drafts','expense_approvals','locked_settlements','locked_settlement_lines','external_payments','payment_allocations','payment_reversals','settlement_corrections','driver_credits','credit_allocations','opening_balances','issued_statements','finance_closes','automation_settings','automation_health','final_reviews','assignment_captures','statement_files','statement_recipients','statement_deliveries','accounting_mappings','accounting_packages','accounting_handoffs','correction_details','split_leg_verifications','earning_correction_proposals']) {
  denied(await http(rest, `/${name}?select=*`, { token: driverUser.token, method: 'GET', headers: { 'accept-profile': 'driver_pay' } }), `private schema unavailable: ${name}`);
}
const publicProfile = ok(await http(rest, `/driver_profiles?id=eq.${driver}&select=*`, { token: driverUser.token, method: 'GET' }), 'driver own profile');
assert.equal(publicProfile.length, 1); assert.equal(publicProfile[0].pay_rate, null); assert.equal(publicProfile[0].pay_basis, null); assert.equal(publicProfile[0].payout_terms, null); checked('public driver profile does not leak legacy terms');
sql(`UPDATE public.user_profiles SET account_status='suspended' WHERE auth_user_id=${uuid(admin.id)};`);
denied(await rpc('driver_pay_list_agreement_versions', admin.token, read), 'already-issued token denied after suspension', /ACTOR_NOT_ACTIVE/);
assert.equal(sql(`select count(*) from driver_pay.agreement_versions where org_id=${uuid(orgA)};`), '2');
assert.equal(sql(`select count(*) from driver_pay.segment_assignments where org_id=${uuid(orgA)};`), '2');
assert.equal(sql(`select count(*) from driver_pay.earning_events where org_id=${uuid(orgA)};`),'2');
checked('no unauthorised or duplicate writes');
console.log(`PASS: ${checks} real Auth/PostgREST checks against disposable database`);
