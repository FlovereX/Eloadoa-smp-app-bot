export function validateMaintenance(value, generatedAt) {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 2 ||
      !["open", "locked", "countdown"].includes(value.mode) || !Number.isSafeInteger(value.deadline)) throw new Error("Invalid maintenance state");
  if (value.mode === "countdown") {
    if (value.deadline < 1 || value.deadline > generatedAt + 90000000) throw new Error("Invalid shutdown deadline");
  } else if (value.deadline !== 0) throw new Error("Invalid maintenance deadline");
  return {mode:value.mode,deadline:value.deadline};
}
