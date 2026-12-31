// CR-36: what the status of an investment (or a portfolio) means for the totals.
// One definition for every rule: the same word in Arabic or English, in any letter case.
// Any other name is the user's own status, and stays out of the totals as before.
const WORDS = {
  active: ["active", "نشط", "نشطة"],
  paused: ["paused", "موقوف", "موقوفة"],
  closed: ["closed", "مغلق", "مغلقة"],
};
// "active" | "paused" | "closed" | "other". No status reads as active.
export const statusKind = (status) => {
  const word = String(status || "Active").trim().toLowerCase();
  return Object.keys(WORDS).find((kind) => WORDS[kind].includes(word)) || "other";
};
export const isActiveInvestment = (inv) => statusKind(inv?.status) === "active";
export const isPausedStatus = (status) => statusKind(status) === "paused";
export const isClosedStatus = (status) => statusKind(status) === "closed";

// Is this investment in the cost and the value? A paused one is still owned, a closed one is
// not. The cash account has its portfolio's status: its money is real until it is withdrawn,
// so it counts in a closed portfolio too.
export const countsInTotals = (inv) => {
  const kind = statusKind(inv?.status);
  return kind === "active" || kind === "paused" || (Boolean(inv?.isCash) && kind === "closed");
};

// Closed, but its quantity is still written: the money it brought was never recorded.
export const isExitMissing = (inv) => Boolean(inv) && !inv.isCash && isClosedStatus(inv.status) && parseFloat(inv.quantity) > 0;
