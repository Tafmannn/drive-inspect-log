// Presentation only. Do not rewrite DVSA data, stored jobs, PODs or invoices.
const makes = [
  "Chery", "CUPRA", "OMODA", "Citroën", "Dacia", "Mazda", "Suzuki", "Honda", "Geely", "Leapmotor",
  "SEAT", "Lexus", "Polestar", "Jeep", "Fiat", "Jaguar", "Mitsubishi", "Alfa Romeo", "Subaru", "smart",
  "Changan", "Alpine", "XPENG", "LEPAS", "AION", "KGM", "Genesis", "Abarth", "DS Automobiles", "INEOS",
  "MAXUS", "Isuzu", "IVECO", "MAN", "GWM", "Skywell", "Chevrolet", "Denza", "LEVC", "SsangYong",
  "Aston Martin", "Bentley", "Ferrari", "Lamborghini", "McLaren", "Rolls-Royce", "Maserati", "Lotus", "Saab", "Fisker",
  "Volkswagen", "Kia", "BMW", "Audi", "MG", "Ford", "Mercedes-Benz", "Toyota", "Škoda", "Vauxhall", "BYD",
  "Hyundai", "JAECOO", "Nissan", "Peugeot", "Volvo", "Renault", "Land Rover", "MINI", "Tesla", "Porsche",
];

function key(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[\s.\u2010-\u2015-]+/g, "");
}

const aliases = new Map([
  ["vw", "volkswagen"], ["mercedes", "mercedesbenz"], ["ds", "dsautomobiles"],
  ["greatwallmotor", "gwm"], ["greatwallmotors", "gwm"], ["kgmobility", "kgm"],
  ["londonelectricvehiclecompany", "levc"], ["ssangyongmotor", "ssangyong"],
  ["ineosautomotive", "ineos"], ["vwcommercialvehicles", "volkswagen"],
  ["volkswagencommercialvehicles", "volkswagen"], ["mercedesbenzvans", "mercedesbenz"],
]);

export function makeKey(make?: string | null) {
  const k = key(make ?? "");
  return aliases.get(k) ?? k;
}

const displayNames = new Map(makes.map(name => [key(name), name]));
// Only recase known words. Preserve engine codes, trim codes and mixed-case names.
const modelWords = new Map([
  "Transit", "Custom", "Connect", "Focus", "Fiesta", "Puma", "Kuga", "Ranger", "Golf", "Polo",
  "Transporter", "Tiguan", "Passat", "Range", "Rover", "Sport", "Evoque", "Discovery", "Defender",
  "Model", "Series", "Estate", "Hatchback", "Saloon", "Limited", "Automatic", "Hybrid", "Electric",
  "Diesel", "Petrol", "Touring", "Cooper", "Corsa", "Astra", "Tucson", "Sportage", "Corolla", "Civic",
  "Qashqai", "Formentor", "Tiggo", "Octavia", "Clio", "Leon", "Swift", "Avenger", "Ocean", "Macan",
].map(word => [word.toUpperCase(), word]));

export function vehicleDisplayName(make?: string | null, model?: string | null) {
  const id = makeKey(make);
  const label = displayNames.get(id) ?? make?.trim();
  const tokens = model?.trim().split(/\s+/).filter(Boolean) ?? [];
  // Match whole leading words, longest first. "Ford" must not strip "Fordson".
  if (id && id !== "dsautomobiles") {
    for (let n = Math.min(4, tokens.length); n > 0; n--) {
      if (makeKey(tokens.slice(0, n).join(" ")) === id) {
        tokens.splice(0, n);
        break;
      }
    }
  }
  if (id === "dsautomobiles" && /^ds automobiles /i.test(tokens.join(" "))) tokens.splice(0, 2);
  const prefix = id === "dsautomobiles" && tokens[0]?.toUpperCase() === "DS" ? "" : label;
  return [prefix, ...tokens.map(t => modelWords.get(t) ?? t)].filter(Boolean).join(" ");
}
