-- 0015_admin_customers: admin console step 3, customers and marketing.
-- Grants for konnex_admin_app (0013_admin.sql) for the actions in
-- services/api/src/domain/admin-customers.ts. Profile fields (name, email,
-- phone, addresses) stay read only here: the customer edits them in their
-- account and Salesforce owns service work (ADR 0006, 0011).
SET search_path = konnex, public;

-- Correct a consent record (source = 'admin'). Consent is append only, so a
-- correction is a new row and the history stays.
GRANT INSERT ON consent TO konnex_admin_app;

-- Internal notes on a customer.
GRANT INSERT ON crm_note TO konnex_admin_app;

-- Issue a single-use discount code (kind promotion), or end one early.
GRANT INSERT ON discount_code TO konnex_admin_app;
GRANT UPDATE (issued_at, expires_at) ON discount_code TO konnex_admin_app;

