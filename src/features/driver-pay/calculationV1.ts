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
const RATE = /^(0|[1-9]\d{0,9})(\.\d{1,4})?$(?![\s\S])/;
const SIGNED_RATE = /^-?(0|[1-9]\d{0,9})(\.\d{1,4})?$(?![\s\S])/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/i;
const INPUT_KEYS = new Set(['event','client_id','vehicle_type','scope_confirmed','planned_miles','approved_hours','approved_wait_hours','approved_overnights','approved_reposition_miles','weekend','bank_holiday','urgent','day_fraction','day_other_base_minor','retainer_period','retainer_days','retainer_period_days','adjustment_amount','adjustment_reason','agreed_abort_hours','abort_at_collection']);
const AGGREGATES = ['per_day','daily_guarantee','retainer'];
const fail = (code: string): never => { throw new Error('DRIVER_PAY_CALC_' + code); };
const record = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const own = (x: Obj, key: string) => Object.prototype.hasOwnProperty.call(x,key);
const lowerString = (x: unknown) => typeof x === 'string' ? x.toLowerCase() : undefined;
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
    if (own(c,'client_id') && lowerString(c.client_id) !== lowerString(ctx.client_id)) continue;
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

// These helpers deliberately mirror the order and semantics of SQL validation.
// PostgreSQL btrim(text) removes ASCII spaces, not every Unicode whitespace.
function trimSpaces(value: string): string {
  let start = 0, end = value.length;
  while (start < end && value[start] === ' ') start++;
  while (end > start && value[end - 1] === ' ') end--;
  return value.slice(start, end);
}
function oneOf(value: unknown, choices: string[]): value is string {
  return typeof value === 'string' && choices.includes(value);
}
type Rules = Obj & {components: Obj[]};
function validateRules(rules: unknown): Rules {
  if (!record(rules) || rules.schema_version !== 1 || rules.rounding !== 'half_up_per_component' ||
      !Array.isArray(rules.components) || !rules.components.every(record) ||
      !oneOf(rules.base_stack,['single','additive']) ||
      !oneOf(rules.partial_day,['full_day','approved_fraction']) ||
      rules.hourly_breaks !== 'approved_net_hours') return fail('INVALID_RULES');
  return rules as Rules;
}
function validateTerms(terms: CalculationTerms) {
  const {currency,currency_exponent: exponent,vat_mode,vat_rate} = terms;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$(?![\s\S])/.test(currency) || !Number.isInteger(exponent) ||
      exponent < 0 || exponent > 4 || (currency === 'GBP' && exponent !== 2) ||
      !oneOf(vat_mode,['none','exclusive','inclusive']) || !isRate(vat_rate)) return fail('INVALID_CURRENCY_OR_VAT');
  const vatRate = decimal(vat_rate);
  if (vatRate > 100n*S || (vat_mode === 'none' && vatRate !== 0n)) return fail('INVALID_CURRENCY_OR_VAT');
  const factor = 10n ** BigInt(exponent);
  return {factor, limit: 10000000000n * factor - 1n, vatRate};
}
function validVehicle(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const length = Array.from(value).length;
  return length >= 1 && length <= 100 && value === trimSpaces(value).toLowerCase();
}
function validateContext(context: unknown): Obj & {event: string} {
  if (!record(context)) return fail('INVALID_INPUT');
  if (Object.keys(context).some(k => !INPUT_KEYS.has(k))) return fail('UNKNOWN_INPUT');
  if (!oneOf(context.event,['segment','day','retainer','abort','adjustment'])) return fail('INVALID_EVENT');
  if (context.client_id != null && (typeof context.client_id !== 'string' || !UUID.test(context.client_id))) return fail('INVALID_SCOPE');
  if (context.vehicle_type != null && !validVehicle(context.vehicle_type)) return fail('INVALID_SCOPE');
  return context as Obj & {event: string};
}
type Engine = {
  rules: Rules;
  ctx: Obj & {event: string};
  lines: Line[];
  deferred: string[];
  limit: bigint;
  minor: (product: bigint) => bigint;
  /** An exact fraction of a product, rounded once. */
  ratio: (product: bigint, denominator: bigint) => bigint;
  pick: (kind: string) => Obj | undefined;
  line: (kind: string, amount: bigint) => void;
};
function newEngine(rules: Rules, ctx: Engine['ctx'], factor: bigint, limit: bigint): Engine {
  const lines: Line[] = [];
  return {rules,ctx,lines,deferred:[],limit,
    minor: product => round(product*factor,S*S),
    ratio: (product,denominator) => round(product*factor,S*S*denominator),
    pick: kind => component(rules.components,kind,ctx),
    line: (kind,amount) => { lines.push({kind,amount_minor:amount.toString()}); }};
}
function adjustment(e: Engine): bigint {
  const amount = e.ctx.adjustment_amount, reason = e.ctx.adjustment_reason;
  if (typeof amount !== 'string' || !SIGNED_RATE.test(amount) || typeof reason !== 'string') return fail('INVALID_ADJUSTMENT');
  const reasonLength = Array.from(trimSpaces(reason)).length;
  if (reasonLength < 1 || reasonLength > 1000) return fail('INVALID_ADJUSTMENT');
  const subtotal = e.minor(decimal(amount)*S);
  e.line('adjustment',subtotal);
  return subtotal;
}
function requireAggregateScope(e: Engine, kinds: string[]): void {
  const scoped = e.rules.components.some(c => oneOf(c.kind,kinds) && (own(c,'client_id') || own(c,'vehicle_type')));
  if (scoped && e.ctx.scope_confirmed !== true) fail('AGGREGATE_SCOPE_UNCONFIRMED');
}
function retainer(e: Engine): bigint {
  requireAggregateScope(e,['retainer']);
  const c = e.pick('retainer');
  if (!c) return fail('NOT_APPLICABLE');
  if (!oneOf(e.ctx.retainer_period,['week','month']) || e.ctx.retainer_period !== c.unit) return fail('RETAINER_PERIOD_MISMATCH');
  const amount = own(e.ctx,'retainer_days') || own(e.ctx,'retainer_period_days') ? partRetainer(e,c) : e.minor(quantity(c,'rate')*S);
  e.line('retainer',amount);
  return amount;
}
/** The days from the first pay date, out of all the days in that week or month. */
function partRetainer(e: Engine, c: Obj): bigint {
  const days = quantity(e.ctx,'retainer_days'), all = quantity(e.ctx,'retainer_period_days');
  const lengths = e.ctx.retainer_period === 'week' ? [7n] : [28n,29n,30n,31n];
  if (days % S !== 0n || days < S || days >= all || !lengths.some(n => n*S === all)) return fail('INVALID_RETAINER_DAYS');
  return e.ratio(quantity(c,'rate')*days,all/S);
}
function guaranteeTopUp(e: Engine, guarantee: Obj, dayBase: bigint, fraction: bigint): bigint {
  const prior = e.ctx.day_other_base_minor;
  if (typeof prior !== 'string' || !/^(0|[1-9]\d{0,13})$(?![\s\S])/.test(prior)) return fail('MISSING_OR_INVALID_QUANTITY:day_other_base_minor');
  if (BigInt(prior) > e.limit) return fail('AMOUNT_LIMIT');
  const fee = max(e.minor(quantity(guarantee,'rate')*fraction)-dayBase-BigInt(prior),0n);
  e.line('daily_guarantee',fee);
  return fee;
}
function day(e: Engine): bigint {
  requireAggregateScope(e,['per_day','daily_guarantee']);
  const c = e.pick('per_day'), guarantee = e.pick('daily_guarantee');
  if (!c && !guarantee) return fail('NOT_APPLICABLE');
  const fraction = quantity(e.ctx,'day_fraction');
  if (fraction <= 0n || fraction > S || (e.rules.partial_day === 'full_day' && fraction !== S)) return fail('INVALID_DAY_FRACTION');
  const base = c ? e.minor(quantity(c,'rate')*fraction) : 0n;
  if (c) e.line('per_day',base);
  return base + (guarantee ? guaranteeTopUp(e,guarantee,base,fraction) : 0n);
}
type Base = {amount: bigint; count: number};
function baseProduct(e: Engine, c: Obj, kind: string): bigint {
  if (kind === 'per_mile') return mileage(c,quantity(e.ctx,'planned_miles'));
  if (kind === 'hourly') {
    const hours = e.ctx.event === 'abort' ? 'agreed_abort_hours' : 'approved_hours';
    return quantity(c,'rate') * quantity(e.ctx,hours);
  }
  return quantity(c,'rate') * S;
}
function minimumTopUp(e: Engine, base: Base): bigint {
  const minimum = e.pick('minimum_job');
  if (!minimum) return 0n;
  if (!base.count) return fail('MINIMUM_WITHOUT_SEGMENT_BASE');
  const fee = max(e.minor(quantity(minimum,'rate')*S)-base.amount,0n);
  e.line(e.ctx.event === 'abort' ? 'abort_minimum_job' : 'minimum_job',fee);
  return fee;
}
function segmentBase(e: Engine): Base {
  const base: Base = {amount:0n,count:0};
  for (const kind of ['per_mile','per_job','hourly']) {
    const c = e.pick(kind);
    if (!c) continue;
    const fee = e.minor(baseProduct(e,c,kind));
    e.line(e.ctx.event === 'abort' ? 'abort_'+kind : kind,fee);
    base.count++;
    base.amount += fee;
  }
  if (base.count > 1 && e.rules.base_stack !== 'additive') return fail('AMBIGUOUS_BASE_STACK');
  base.amount += minimumTopUp(e,base);
  return base;
}
function addDeferred(e: Engine): void {
  for (const kind of AGGREGATES) if (e.rules.components.some(c => c.kind === kind)) e.deferred.push(kind);
}
function supplementQuantity(e: Engine, kind: string): bigint {
  switch (kind) {
    case 'waiting': return quantity(e.ctx,'approved_wait_hours');
    case 'overnight': return quantity(e.ctx,'approved_overnights');
    case 'repositioning': return quantity(e.ctx,'approved_reposition_miles');
    default: return S;
  }
}
function supplementFee(e: Engine, c: Obj, kind: string, base: Base): bigint {
  if (c.unit === 'percent') {
    if (!base.count) return fail('UPLIFT_WITHOUT_SEGMENT_BASE');
    return round(base.amount*quantity(c,'rate'),100n*S);
  }
  const n = supplementQuantity(e,kind);
  if (kind === 'overnight' && n%S !== 0n) return fail('INVALID_OVERNIGHTS');
  if (kind === 'waiting' && own(c,'free_minutes')) return e.ratio(max(n*60n-quantity(c,'free_minutes'),0n)*quantity(c,'rate'),60n);
  return e.minor(n*quantity(c,'rate'));
}
function enabledSupplement(e: Engine, kind: string, weekend: boolean, holiday: boolean): boolean {
  switch (kind) {
    case 'weekend_uplift': return weekend;
    case 'bank_holiday_uplift': return holiday;
    case 'urgent': return flag(e.ctx,'urgent');
    default: return true;
  }
}
function selectedUplifts(e: Engine, base: Base): [boolean, boolean] {
  const w = e.pick('weekend_uplift'), h = e.pick('bank_holiday_uplift');
  let weekend = w ? flag(e.ctx,'weekend') : false;
  let holiday = h ? flag(e.ctx,'bank_holiday') : false;
  if (w && h && weekend && holiday) {
    // Compare the payable amounts, not nominal percentage versus fixed rates.
    // Bank holiday is the deterministic label for ties.
    if (supplementFee(e,w,'weekend_uplift',base) > supplementFee(e,h,'bank_holiday_uplift',base)) holiday = false;
    else weekend = false;
  }
  return [weekend, holiday];
}
function supplements(e: Engine, base: Base): bigint {
  const [weekend, holiday] = selectedUplifts(e,base);
  let subtotal = 0n;
  for (const kind of ['waiting','weekend_uplift','bank_holiday_uplift','overnight','urgent','repositioning']) {
    const c = e.pick(kind);
    if (!c || !enabledSupplement(e,kind,weekend,holiday)) continue;
    const fee = supplementFee(e,c,kind,base);
    e.line(kind,fee);
    subtotal += fee;
  }
  return subtotal;
}
function segment(e: Engine): bigint {
  addDeferred(e);
  const base = segmentBase(e);
  const subtotal = base.amount + supplements(e,base);
  if (!e.lines.length && !e.deferred.length) return fail('NOT_APPLICABLE');
  return subtotal;
}
function abort(e: Engine): bigint {
  const policy = record(e.rules.abort) ? e.rules.abort : {};
  if (policy.mode === 'fixed') {
    if (own(policy,'stage') && policy.stage !== 'collection') return fail('INVALID_ABORT_POLICY');
    const rate = e.minor(quantity(policy,'rate')*S);
    // Collection-only fee: a reviewer must say whether the driver got there.
    const fee = own(policy,'stage') && !flag(e.ctx,'abort_at_collection') ? 0n : rate;
    e.line('abort_fixed',fee);
    return fee;
  }
  if (policy.mode !== 'full_agreed') return fail('INVALID_ABORT_POLICY');
  addDeferred(e);
  if (e.deferred.length) return fail('ABORT_AGGREGATE_POLICY_REQUIRED');
  const base = segmentBase(e);
  if (!base.count) return fail('NOT_APPLICABLE');
  return base.amount;
}
function calculateSubtotal(e: Engine): bigint {
  switch (e.ctx.event) {
    case 'adjustment': return adjustment(e);
    case 'day': return day(e);
    case 'retainer': return retainer(e);
    case 'abort': return abort(e);
    default: return segment(e);
  }
}
function taxTotals(subtotal: bigint, vatMode: string, vatRate: bigint) {
  if (vatMode === 'inclusive') {
    const net = round(subtotal*100n*S,100n*S+vatRate);
    return {net,vat:subtotal-net,gross:subtotal};
  }
  if (vatMode === 'exclusive') {
    const vat = round(subtotal*vatRate,100n*S);
    return {net:subtotal,vat,gross:subtotal+vat};
  }
  return {net:subtotal,vat:0n,gross:subtotal};
}

/** Accepts version-1 validated agreement rules and explicit hypothetical facts. */
export function calculateDriverPayV1(rules: unknown, terms: CalculationTerms, context: unknown): CalculationResult {
  const checked = validateRules(rules);
  const {factor,limit,vatRate} = validateTerms(terms);
  const ctx = validateContext(context);
  const e = newEngine(checked,ctx,factor,limit);
  const {net,vat,gross} = taxTotals(calculateSubtotal(e),terms.vat_mode,vatRate);
  if ([net,vat,gross,...e.lines.map(l=>BigInt(l.amount_minor))].some(n=>abs(n)>limit)) return fail('AMOUNT_LIMIT');
  return {engine_version:'driver_pay_v1',event:ctx.event,currency:terms.currency,currency_exponent:terms.currency_exponent,
    vat_mode:terms.vat_mode,lines:e.lines,deferred_components:e.deferred,
    net_minor:net.toString(),vat_minor:vat.toString(),gross_minor:gross.toString()};
}
