import { getProfileByCustomerRef, klaviyoServerEnabled } from "../integrations/klaviyo";
import { customerRefByEmail, getContactByCustomerRef, salesforceEnabled } from "../integrations/salesforce";

// The phase 4 gate against the real vendors: does one customer_ref exist as
// a Salesforce Contact (Konnex_Customer_Id__c) and a Klaviyo profile
// (external_id)? Reads keys from services/api/.env.local.
//   npm run gate:crm -w services/api -- <customer_ref | email used at checkout>
const arg = process.argv[2] ?? "";
if (!/^[0-9a-f-]{36}$/i.test(arg) && !arg.includes("@")) {
  console.error("Usage: npm run gate:crm -w services/api -- <customer_ref | email>");
  process.exit(2);
}
if (!salesforceEnabled() || !klaviyoServerEnabled()) {
  console.error("Set SALESFORCE_LOGIN_URL, SALESFORCE_CLIENT_ID, SALESFORCE_CLIENT_SECRET and KLAVIYO_PRIVATE_KEY first (docs/phase-4-setup.md).");
  process.exit(2);
}
const ref = arg.includes("@") ? await customerRefByEmail(arg) : arg;
if (!ref) {
  console.error(`No Salesforce Contact with a Konnex id for ${arg}: FAIL`);
  process.exit(1);
}
const [contact, profile] = await Promise.all([getContactByCustomerRef(ref), getProfileByCustomerRef(ref)]);
console.log("Salesforce Contact:", contact ? { Id: contact.Id, Email: contact.Email, Konnex_Customer_Id__c: contact.Konnex_Customer_Id__c } : "not found");
console.log("Klaviyo profile:   ", profile ? { id: profile.id, email: profile.attributes.email, external_id: profile.attributes.external_id } : "not found");
const pass = contact?.Konnex_Customer_Id__c === ref && profile?.attributes.external_id === ref;
console.log(pass ? "PASS: one customer id in PostgreSQL, Salesforce and Klaviyo" : "FAIL");
process.exit(pass ? 0 : 1);
