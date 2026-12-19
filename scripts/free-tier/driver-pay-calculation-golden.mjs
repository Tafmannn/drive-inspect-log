// The same explicit expected results are consumed by Vitest. Never exercise a
// hosted connection. No writes or calls to the public preview endpoint here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
assert.equal(process.env.AXENTRA_DISPOSABLE_DB, 'YES');
assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.PGPORT, '54322');
const env = { ...process.env, PGUSER:'postgres', PGDATABASE:'postgres', PGPASSWORD:'postgres', PGSSLMODE:'disable' };
for (const name of ['AXENTRA_TARGET_DB_URL','DATABASE_URL','SUPABASE_DB_URL','STAGING_DB_URL','PGSERVICE','PGSERVICEFILE','PGHOSTADDR']) {
  assert.ok(!env[name], 'Refusing connection override: '+name);
}
const sql = (input) => execFileSync('psql',['-X','-Atq','-v','ON_ERROR_STOP=1'],{env,input,encoding:'utf8',timeout:30000,stdio:['pipe','pipe','pipe']}).trim();
assert.equal(sql("select shobj_description(oid,'pg_database') from pg_database where datname=current_database();"),'axentra-local-disposable');
const q = value => "'" + String(value).replaceAll("'","''") + "'";
const vectors = JSON.parse(readFileSync(new URL('../../supabase/tests/fixtures/driver-pay-calc-v1.json',import.meta.url),'utf8'));
for(const v of vectors){
  const {currency,currency_exponent,vat_mode,vat_rate}=v.terms;
  const statement = 'SELECT driver_pay.calculate_v1('+[q(JSON.stringify(v.rules))+'::jsonb',q(currency),Number(currency_exponent),q(vat_mode),q(vat_rate),q(JSON.stringify(v.context))+'::jsonb'].join(',')+')::text;';
  if(v.expectedError) {
    assert.throws(()=>sql(statement),e=>String(e.stderr).split('\n').some(l=>l.trim()==='ERROR:  '+v.expectedError),v.id);
  } else {
    assert.deepEqual(JSON.parse(sql(statement)),v.expected,v.id);
  }
  console.log('PASS SQL '+v.id);
}
console.log('PASS: '+vectors.length+' shared calculation golden vectors (PostgreSQL numeric)');
