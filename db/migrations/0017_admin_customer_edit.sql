-- 0017_admin_customer_edit: full customer editing in the admin console
-- (Phil, 2026-12-21). Ops can correct a customer's name, email, phone and
-- date of birth, and manage their addresses. Each change is audited and goes
-- to Salesforce and Klaviyo as customer.changed (PostgreSQL owns these fields;
-- Salesforce sends back consent only). Erasure and merges stay out of scope.
SET search_path = konnex, public;

GRANT UPDATE (first_name, last_name, email, phone_e164, date_of_birth) ON customer TO konnex_admin_app;
GRANT INSERT, DELETE ON address TO konnex_admin_app;
GRANT UPDATE (line1, line2, town, county, postcode, is_default) ON address TO konnex_admin_app;
