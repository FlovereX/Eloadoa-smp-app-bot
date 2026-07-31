const SITE_BASE_URL = (process.env.SMP_SITE_BASE_URL || "https://floverex.dev").replace(/\/$/, "");
const BOT_API_KEY = process.env.SMP_BOT_API_KEY;

if (!BOT_API_KEY) {
  console.warn("SMP_BOT_API_KEY is not set — calls to the website API will be rejected.");
}

function authHeaders() {
  return {
    Authorization: `Bearer ${BOT_API_KEY}`,
    "Content-Type": "application/json",
  };
}

/** Fetch all currently-pending SMP applications from the website. */
export async function fetchPendingApplications() {
  const res = await fetch(`${SITE_BASE_URL}/api/smp-applications?status=pending`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`Failed to fetch applications: ${res.status}`);
  return res.json();
}

/** Update an application's status (accepted/denied) on the website. */
export async function updateApplicationStatus(id, status, denyReason) {
  const res = await fetch(`${SITE_BASE_URL}/api/smp-applications`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify(
      denyReason !== undefined ? { id, status, denyReason } : { id, status }
    ),
  });
  if (!res.ok) throw new Error(`Failed to update application: ${res.status}`);
  return res.json();
}
