export type Obs = {
  rr: number;
  spo2: number;
  spo2_scale: 1 | 2;
  oxygen: boolean;
  sbp: number;
  pulse: number;
  consciousness: "A" | "C" | "V" | "P" | "U";
  temp: number;
};

function rrScore(v: number) {
  if (v <= 8) return 3;
  if (v <= 11) return 1;
  if (v <= 20) return 0;
  if (v <= 24) return 2;
  return 3;
}
function spo2Score(v: number, scale: 1 | 2, oxygen: boolean) {
  if (scale === 1) {
    if (v <= 91) return 3;
    if (v <= 93) return 2;
    if (v <= 95) return 1;
    return 0;
  }
  if (v <= 83) return 3;
  if (v <= 85) return 2;
  if (v <= 87) return 1;
  if (v <= 92) return 0;
  if (!oxygen) {
    if (v <= 94) return 1;
    if (v <= 96) return 2;
    return 3;
  }
  if (v <= 94) return 1;
  if (v <= 96) return 2;
  return 3;
}
function sbpScore(v: number) {
  if (v <= 90) return 3;
  if (v <= 100) return 2;
  if (v <= 110) return 1;
  if (v <= 219) return 0;
  return 3;
}
function pulseScore(v: number) {
  if (v <= 40) return 3;
  if (v <= 50) return 1;
  if (v <= 90) return 0;
  if (v <= 110) return 1;
  if (v <= 130) return 2;
  return 3;
}
function tempScore(v: number) {
  if (v <= 35.0) return 3;
  if (v <= 36.0) return 1;
  if (v <= 38.0) return 0;
  if (v <= 39.0) return 1;
  return 2;
}

export function scoreNews2(o: Obs) {
  const parts = {
    rr: rrScore(o.rr),
    spo2: spo2Score(o.spo2, o.spo2_scale, o.oxygen),
    oxygen: o.oxygen ? 2 : 0,
    sbp: sbpScore(o.sbp),
    pulse: pulseScore(o.pulse),
    consciousness: o.consciousness === "A" ? 0 : 3,
    temp: tempScore(o.temp),
  };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  const single3 = Object.values(parts).some((n) => n === 3);
  let risk = "low";
  let colour = "green";
  if (total >= 7) { risk = "high"; colour = "red"; }
  else if (total >= 5) { risk = "medium"; colour = "amber"; }
  else if (single3) { risk = "low-medium"; colour = "amber"; }
  return { total, parts, risk, colour, single3 };
}
