// Pure hypothetical preview. Authoritative payable calculations must be
// constructed server-side from approved evidence, never from this result.
// BigInt fixed-point (four decimals in, eight for products) avoids IEEE-754
// and exactly matches PostgreSQL numeric's half-away-from-zero rounding.
type Obj = Record<string, unknown>;
type Line = { kind: string; amount_minor: string };
export type CalculationTerms = { currency: string; currency_exponent: number; vat_mode: string; vat_rate: string };
export type CalculationResult = Omit<CalculationTerms, 'vat_rate'> & {
  engine_version: 'driver_pay_v1'; event: string; lines: Line[];
  deferred_components: string[]; net_minor: string; vat_minor: string; gross_minor: string;
};

const S = 10000n;
const RATE = /^(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?$(?![\s\S])/;
const SIGNED_RATE = /^-?(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?$(?![\s\S])/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/i;
const INPUT_KEYS = new Set(['event','client_id','vehicle_type','scope_confirmed','planned_miles','approved_hours','approved_wait_hours','approved_overnights','approved_reposition_miles','weekend','bank_holiday','urgent','day_fraction','day_other_base_minor','retainer_period','adjustment_amount','adjustment_reason','agreed_abort_hours']);
const AGGREGATES = ['per_day','daily_guarantee','retainer'];
const fail = (code: string): never => { throw new Error('DRIVER_PAY_CALC_' + code); };
const record = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const own = (x: Obj, key: string) => Object.prototype.hasOwnProperty.call(x,key);
const isRate = (x: unknown): x is string => typeof x === 'string' && RATE.test(x);
function decimal(value: string): bigint {
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  return (negative ? -1n : 1n) * (BigInt(whole) * S + BigInt(fraction.padEnd(4,'0')));
}
function quantity(o: Obj, key: string): bigint {
  const v = o[key];
  if (!isRate(v)) return fail('MISSING_OR_INVALID_QUANTITY:' + key);
  return decimal(v);
}
function flag(o: Obj, key: string): boolean {
  const v = o[key];
  if (typeof v !== 'boolean') return fail('MISSING_OR_INVALID_FLAG:' + key);
  return v;
}
function round(n: bigint, d: bigint): bigint {
  const sign = n < 0n ? -1n : 1n;
  return sign * ((2n * n * sign + d) / (2n * d));
}
const max = (a: bigint,b: bigint) => a > b ? a : b;
const min = (a: bigint,b: bigint) => a < b ? a : b;
const abs = (a: bigint) => a < 0n ? -a : a;
function component(components: Obj[], kind: string, ctx: Obj): Obj | undefined {
  let selected: Obj | undefined;
  let best = -1, tie = false;
  for (const c of components) {
    if (c.kind !== kind) continue;
    if (own(c,'client_id') && String(c.client_id).toLowerCase() !== String(ctx.client_id).toLowerCase()) continue;
    if (own(c,'vehicle_type') && c.vehicle_type !== ctx.vehicle_type) continue;
    const score = Number(own(c,'client_id')) + Number(own(c,'vehicle_type'));
    if (score > best) { selected = c; best = score; tie = false; }
    else if (score === best) tie = true;
  }
  if (tie) fail('AMBIGUOUS_COMPONENT:' + kind);
  return selected;
}
function mileage(c: Obj, miles: bigint): bigint {
  if (!own(c,'bands')) return miles * quantity(c,'rate');
  if (!Array.isArray(c.bands)) return fail('INVALID_BANDS');
  let prev = 0n, total = 0n, open = false;
  for (const band of c.bands) {
    if (!record(band) || open) return fail('INVALID_BANDS');
    let upper: bigint;
    if (band.up_to === null) { upper = max(miles,prev); open = true; }
    else { upper = quantity(band,'up_to'); if (upper <= prev) return fail('INVALID_BANDS'); }
    total += max(min(miles,upper)-prev,0n) * quantity(band,'rate');
    prev = upper;
  }
  if (!open) return fail('INVALID_BANDS');
  return total;
}

/** Accepts version-1 validated agreement rules and explicit hypothetical facts. */
export function calculateDriverPayV1(rules: unknown, terms: CalculationTerms, context: unknown): CalculationResult {
  if (!record(rules) || rules.schema_version !== 1 || rules.rounding !== 'half_up_per_component' ||
    !Array.isArray(rules.components) || !rules.components.every(record) ||
    !['single','additive'].includes(String(rules.base_stack)) ||
    !['full_day','approved_fraction'].includes(String(rules.partial_day)) ||
    rules.hourly_breaks !== 'approved_net_hours') return fail('INVALID_RULES');
  const components = rules.components as Obj[];
  const {currency,currency_exponent: exponent,vat_mode,vat_rate} = terms;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$(?![\s\S])/.test(currency) || !Number.isInteger(exponent) ||
    exponent < 0 || exponent > 4 || (currency === 'GBP' && exponent !== 2) ||
    !['none','exclusive','inclusive'].includes(vat_mode) || !isRate(vat_rate)) return fail('INVALID_CURRENCY_OR_VAT');
  const vatRate = decimal(vat_rate);
  if (vatRate > 100n*S || (vat_mode === 'none' && vatRate !== 0n)) return fail('INVALID_CURRENCY_OR_VAT');
  const factor = 10n ** BigInt(exponent), limit = 10000000000n * factor - 1n;
  const toMinor = (product: bigint) => round(product * factor,S*S);
  if (!record(context)) return fail('INVALID_INPUT');
  const ctx = context;
  if (Object.keys(ctx).some(k => !INPUT_KEYS.has(k))) return fail('UNKNOWN_INPUT');
  const event = ctx.event;
  if (typeof event !== 'string' || !['segment','day','retainer','abort','adjustment'].includes(event)) return fail('INVALID_EVENT');
  if (ctx.client_id != null && (typeof ctx.client_id !== 'string' || !UUID.test(ctx.client_id))) return fail('INVALID_SCOPE');
  if (ctx.vehicle_type != null && (typeof ctx.vehicle_type !== 'string' || ctx.vehicle_type.length < 1 ||
      ctx.vehicle_type.length > 100 || ctx.vehicle_type !== ctx.vehicle_type.replace(/^ +| +$/g,'').toLowerCase())) return fail('INVALID_SCOPE');
  const lines: Line[] = [], deferred: string[] = [];
  let subtotal = 0n;
  const line = (kind: string, amount: bigint) => { lines.push({kind,amount_minor: amount.toString()}); };
  const pick = (kind: string) => component(components,kind,ctx);
  if (event === 'adjustment') {
    const a = ctx.adjustment_amount, reason = ctx.adjustment_reason;
    if (typeof a !== 'string' || !SIGNED_RATE.test(a) || typeof reason !== 'string' ||
      reason.replace(/^ +| +$/g,'').length < 1 || reason.replace(/^ +| +$/g,'').length > 1000) return fail('INVALID_ADJUSTMENT');
    subtotal = toMinor(decimal(a)*S);
    line('adjustment',subtotal);
  } else if (event === 'day' || event === 'retainer') {
    const kinds = event === 'day' ? ['per_day','daily_guarantee'] : ['retainer'];
    if (components.some(c => kinds.includes(String(c.kind)) && (own(c,'client_id') || own(c,'vehicle_type'))) &&
      ctx.scope_confirmed !== true) return fail('AGGREGATE_SCOPE_UNCONFIRMED');
    if (event === 'retainer') {
      const c = pick('retainer');
      if (!c) return fail('NOT_APPLICABLE');
      if (!['week','month'].includes(String(ctx.retainer_period)) || ctx.retainer_period !== c.unit) return fail('RETAINER_PERIOD_MISMATCH');
      subtotal = toMinor(quantity(c,'rate')*S);
      line('retainer',subtotal);
    } else {
      const c = pick('per_day'), guarantee = pick('daily_guarantee');
      if (!c && !guarantee) return fail('NOT_APPLICABLE');
      const fraction = quantity(ctx,'day_fraction');
      if (fraction <= 0n || fraction > S || (rules.partial_day === 'full_day' && fraction !== S)) return fail('INVALID_DAY_FRACTION');
      let dayBase=0n;
      if (c) { dayBase = toMinor(quantity(c,'rate')*fraction); subtotal = dayBase; line('per_day',dayBase); }
      if (guarantee) {
        const prior = ctx.day_other_base_minor;
        if (typeof prior !== 'string' || !/^(0|[1-9][0-9]{0,13})$/.test(prior)) return fail('MISSING_OR_INVALID_QUANTITY:day_other_base_minor');
        if (BigInt(prior) > limit) return fail('AMOUNT_LIMIT');
        const fee = max(toMinor(quantity(guarantee,'rate')*fraction)-dayBase-BigInt(prior),0n);
        line('daily_guarantee',fee); subtotal += fee;
      }
    }
  } else {
    const abort = record(rules.abort) ? rules.abort : {};
    if (event === 'abort' && abort.mode === 'fixed') {
      subtotal = toMinor(quantity(abort,'rate')*S); line('abort_fixed',subtotal);
    } else {
      if (event === 'abort' && abort.mode !== 'full_agreed') return fail('INVALID_ABORT_POLICY');
      for (const kind of AGGREGATES) if (components.some(c => c.kind === kind)) deferred.push(kind);
      if (event === 'abort' && deferred.length) return fail('ABORT_AGGREGATE_POLICY_REQUIRED');
      let base = 0n, count = 0;
      for (const kind of ['per_mile','per_job','hourly']) {
        const c = pick(kind);
        if (!c) continue;
        count++;
        const product = kind === 'per_mile' ? mileage(c,quantity(ctx,'planned_miles')) :
          quantity(c,'rate') * (kind === 'hourly' ? quantity(ctx,event === 'abort' ? 'agreed_abort_hours' : 'approved_hours') : S);
        const fee = toMinor(product);
        line(event === 'abort' ? 'abort_'+kind : kind,fee); base += fee;
      }
      if (count > 1 && rules.base_stack !== 'additive') return fail('AMBIGUOUS_BASE_STACK');
      const minimum = pick('minimum_job');
      if (minimum) {
        if (!count) return fail('MINIMUM_WITHOUT_SEGMENT_BASE');
        const fee = max(toMinor(quantity(minimum,'rate')*S)-base,0n);
        line(event === 'abort' ? 'abort_minimum_job' : 'minimum_job',fee); base += fee;
      }
      subtotal = base;
      if (event === 'abort') { if (!count) return fail('NOT_APPLICABLE'); }
      else {
        const weekend = pick('weekend_uplift') ? flag(ctx,'weekend') : false;
        const holiday = pick('bank_holiday_uplift') ? flag(ctx,'bank_holiday') : false;
        if (weekend && holiday) return fail('UPLIFT_OVERLAP_UNRESOLVED');
        for (const kind of ['waiting','weekend_uplift','bank_holiday_uplift','overnight','urgent','repositioning']) {
          const c = pick(kind);
          if (!c || (kind === 'weekend_uplift' && !weekend) || (kind === 'bank_holiday_uplift' && !holiday) ||
              (kind === 'urgent' && !flag(ctx,'urgent'))) continue;
          let fee: bigint;
          if (c.unit === 'percent') {
            if (!count) return fail('UPLIFT_WITHOUT_SEGMENT_BASE');
            fee = round(base*quantity(c,'rate'),100n*S);
          } else {
            const n = kind === 'waiting' ? quantity(ctx,'approved_wait_hours') : kind === 'overnight' ? quantity(ctx,'approved_overnights') :
              kind === 'repositioning' ? quantity(ctx,'approved_reposition_miles') : S;
            if (kind === 'overnight' && n%S !== 0n) return fail('INVALID_OVERNIGHTS');
            fee = toMinor(n*quantity(c,'rate'));
          }
          line(kind,fee); subtotal += fee;
        }
        if (!lines.length && !deferred.length) return fail('NOT_APPLICABLE');
      }
    }
  }
  let net=subtotal, vat=0n, gross=subtotal;
  if (vat_mode === 'inclusive') { net = round(gross*100n*S,100n*S+vatRate); vat = gross-net; }
  else if (vat_mode === 'exclusive') { vat = round(net*vatRate,100n*S); gross=net+vat; }
  if ([net,vat,gross,...lines.map(l=>BigInt(l.amount_minor))].some(n=>abs(n)>limit)) return fail('AMOUNT_LIMIT');
  return {engine_version:'driver_pay_v1',event,currency,currency_exponent:exponent,vat_mode,lines,deferred_components:deferred,
    net_minor:net.toString(),vat_minor:vat.toString(),gross_minor:gross.toString()};
}
