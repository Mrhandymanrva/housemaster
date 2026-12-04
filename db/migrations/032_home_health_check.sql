-- =====================================================================
-- 032_home_health_check.sql — the Home Health Check walkthrough.
--
-- An inspector walks the house against a short checklist and puts every item
-- in one of four buckets: Urgent Safety Issue, Recommended Repair, Monitor,
-- Looks Great. The homeowner gets a report with photos, by email and at a
-- link, and can ask Mr. Handyman to quote the repairs.
--
-- Ported from the Mr. Handyman CSR tool, where techs ran it after a repair.
-- Inspectors do not do the repair, so nothing here prices anything: a finding
-- is a finding, and the repair goes to the handyman as a referral.
--
-- Three tables:
--   hhc_settings         one row — company name, report link, referral address
--   hhc_checklist_items  the checklist, editable in Settings
--   home_health_checks   one row per walkthrough
--
-- A check copies the checklist into itself when it starts. Editing the
-- checklist next month must not rewrite a report the homeowner already has.
-- =====================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS hhc_settings (
  id                 int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name       text NOT NULL DEFAULT 'HouseMaster',
  company_phone      text,
  -- The address homeowners reach the report at, e.g. https://ops.example.com.
  -- Without it the email still carries the PDF but no "view online" link.
  public_url         text,
  -- Sender shown on the report email. The provider credentials are NOT here —
  -- they are environment variables, like every other third-party secret.
  email_from         text,
  email_reply_to     text,
  handyman_enabled   boolean NOT NULL DEFAULT false,
  handyman_name      text NOT NULL DEFAULT 'Mr. Handyman',
  handyman_email     text,
  handyman_phone     text,
  updated_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
INSERT INTO hhc_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS hhc_checklist_items (
  id                 text PRIMARY KEY,
  zone               text NOT NULL CHECK (zone IN ('interior', 'exterior')),
  section            text NOT NULL,
  -- What the homeowner reads on the report.
  customer_label     text NOT NULL,
  -- What the inspector reads on the phone.
  prompt             text NOT NULL DEFAULT '',
  -- The usual fix, handed to Mr. Handyman with a referral. Never a price.
  suggested_repair   text,
  safety_sensitive   boolean NOT NULL DEFAULT false,
  sort               int NOT NULL DEFAULT 100,
  -- Switched off rather than deleted: old reports still name the item.
  active             boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS home_health_checks (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status               text NOT NULL DEFAULT 'in_progress'
                       CHECK (status IN ('in_progress', 'completed', 'sent')),
  -- The homeowner's link. Separate from the id so the id can appear in logs
  -- and URLs inside the app without handing anyone the report.
  public_token         text NOT NULL UNIQUE,

  isn_order_id         uuid REFERENCES isn_orders(id) ON DELETE SET NULL,
  order_number         text,

  customer_name        text,
  customer_email       text,
  customer_phone       text,
  property_address     text,

  inspector_id         uuid REFERENCES employees(id) ON DELETE SET NULL,
  inspector_name       text,
  created_by           uuid REFERENCES users(id) ON DELETE SET NULL,

  -- The checklist as it stood when the walk started (see header).
  checklist            jsonb NOT NULL DEFAULT '[]',
  -- [{ id, item_id, zone, section, label, bucket, note, refer, photos:[{id}], created_at, updated_at }]
  findings             jsonb NOT NULL DEFAULT '[]',
  satisfaction         jsonb,
  -- The homeowner said yes to their details going to Mr. Handyman.
  referral_consent_at  timestamptz,
  referral_consent_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  -- Every send attempt, successful or not: [{ id, channel, status, target, detail, at }]
  deliveries           jsonb NOT NULL DEFAULT '[]',
  -- Quote requests the homeowner made from their report link.
  quote_requests       jsonb NOT NULL DEFAULT '[]',

  started_at           timestamptz NOT NULL DEFAULT now(),
  completed_at         timestamptz,
  presented_at         timestamptz,
  sent_at              timestamptz,
  walkthrough_seconds  int,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS home_health_checks_inspector ON home_health_checks (inspector_id, created_at DESC);
CREATE INDEX IF NOT EXISTS home_health_checks_order ON home_health_checks (isn_order_id);
CREATE INDEX IF NOT EXISTS home_health_checks_status ON home_health_checks (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_touch_hhc_settings ON hhc_settings;
CREATE TRIGGER trg_touch_hhc_settings BEFORE UPDATE ON hhc_settings
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
DROP TRIGGER IF EXISTS trg_touch_hhc_checklist_items ON hhc_checklist_items;
CREATE TRIGGER trg_touch_hhc_checklist_items BEFORE UPDATE ON hhc_checklist_items
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
DROP TRIGGER IF EXISTS trg_touch_home_health_checks ON home_health_checks;
CREATE TRIGGER trg_touch_home_health_checks BEFORE UPDATE ON home_health_checks
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ---------------------------------------------------------------------
-- The starting checklist: the 26 points the Mr. Handyman walkthrough used.
-- Change it in Settings → Health Check; these only seed an empty table.
-- ---------------------------------------------------------------------
INSERT INTO hhc_checklist_items (id, zone, section, customer_label, prompt, suggested_repair, safety_sensitive, sort) VALUES
  ('int_entry_doors', 'interior', 'Doors & Windows', 'Interior doors',
   'Open and close a few interior doors — sticking, rubbing, latch not catching, loose hinges?',
   'Adjust interior door(s) — plane and shim the slab, reset the hinges, and align the strike plate so the door closes and latches cleanly.', false, 10),
  ('int_window_operation', 'interior', 'Doors & Windows', 'Window operation & seals',
   'Check a window per elevation — hard to open, failed seal, damaged sash, drafty?',
   'Service window(s) — free up operation, replace worn weatherstripping, re-seal perimeter.', false, 20),
  ('int_weatherstrip', 'interior', 'Doors & Windows', 'Exterior door weatherstripping',
   'Look for daylight around exterior doors. Check sweeps and thresholds.',
   'Replace door weatherstripping and sweep; adjust threshold to close the gap.', false, 30),
  ('int_caulk_wet_areas', 'interior', 'Kitchen & Baths', 'Tub, shower & sink caulking',
   'Check caulk lines at tub, shower and sink backsplash — cracked, mouldy, pulling away?',
   'Remove failed caulk and re-caulk tub/shower/sink joints with mildew-resistant sealant.', false, 40),
  ('int_grout', 'interior', 'Kitchen & Baths', 'Tile & grout',
   'Any cracked, missing or crumbling grout? Loose tiles?',
   'Re-grout tiled area; reset any loose tile.', false, 50),
  ('int_under_sink', 'interior', 'Kitchen & Baths', 'Under-sink plumbing',
   'Open the cabinets under kitchen and bath sinks — active drips, water staining, swollen cabinet base?',
   'Address under-sink leak and repair water-damaged cabinet base.', true, 60),
  ('int_cabinets', 'interior', 'Kitchen & Baths', 'Cabinets & drawers',
   'Sagging doors, worn hinges, drawer slides binding, loose pulls?',
   'Repair cabinetry — adjust/replace hinges and drawer slides, re-secure hardware, align doors.', false, 70),
  ('int_toilet', 'interior', 'Kitchen & Baths', 'Toilet stability & seal',
   'Rock the toilet gently — loose at the floor? Any staining at the base?',
   'Re-set toilet with new wax ring and secure to floor flange.', false, 80),
  ('int_drywall', 'interior', 'Walls & Ceilings', 'Wall & ceiling condition',
   'Nail pops, seam cracks, dings, prior patch work showing through?',
   'Patch and finish drywall damage; sand, prime and paint to match.', false, 90),
  ('int_water_stains', 'interior', 'Walls & Ceilings', 'Ceiling water staining',
   'Look up in the top-floor rooms and under bathrooms — any brown ring or bubbling?',
   'Investigate source of ceiling water staining, repair drywall and refinish.', true, 100),
  ('int_trim', 'interior', 'Walls & Ceilings', 'Trim & baseboards',
   'Separated mitres, gaps at the wall, damaged or missing sections?',
   'Repair and re-secure trim/baseboard; caulk and touch up paint.', false, 110),
  ('int_tv_mount', 'interior', 'Walls & Ceilings', 'Wall-mounted TV & shelving',
   'Anything mounted that shouldn''t be — TV on drywall anchors, sagging shelves, unsecured furniture?',
   'Re-mount TV/shelving into structural framing with rated hardware; conceal cabling.', true, 120),
  ('int_smoke_co', 'interior', 'Safety & Systems', 'Smoke & CO alarms',
   'One per level and outside sleeping areas? Test button. Check the date on the back — 10 years is end of life.',
   'Supply and install smoke/CO alarms to current placement requirements.', true, 130),
  ('int_gfci', 'interior', 'Safety & Systems', 'GFCI outlets in wet areas',
   'Kitchen, baths, laundry, garage — GFCI present? Press test/reset.',
   'Replace standard receptacle(s) with GFCI protection in wet locations.', true, 140),
  ('int_fixtures', 'interior', 'Safety & Systems', 'Light fixtures & fans',
   'Wobbling ceiling fans, loose fixtures, dead bulbs in hard-to-reach spots, missing cover plates?',
   'Secure/replace light fixture or ceiling fan; balance fan and replace mounting hardware.', false, 150),
  ('int_stairs_rails', 'interior', 'Floors & Stairs', 'Handrails & stair treads',
   'Pull on every handrail. Loose balusters, squeaking or cupped treads?',
   'Re-secure handrail and balusters to framing; repair loose stair treads.', true, 160),
  ('int_flooring', 'interior', 'Floors & Stairs', 'Flooring & transitions',
   'Lifting planks, popped transition strips, soft spots underfoot, trip hazards?',
   'Repair flooring — re-secure loose boards and replace damaged transition strips.', false, 170),
  ('ext_gutters', 'exterior', 'Roofline & Drainage', 'Gutters & downspouts',
   'Debris packed in, sagging runs, separated seams, downspouts discharging at the foundation?',
   'Clean gutters and downspouts, re-secure loose runs, seal seams and extend discharge away from the foundation.', false, 210),
  ('ext_fascia_soffit', 'exterior', 'Roofline & Drainage', 'Fascia & soffit',
   'Rot, peeling paint, open soffit panels, wildlife entry points?',
   'Replace rotted fascia/soffit sections, prime and paint, close entry points.', false, 220),
  ('ext_siding', 'exterior', 'Entry & Siding', 'Siding & exterior trim',
   'Loose or missing pieces, soft trim at corners and windows, failed caulk joints?',
   'Replace damaged siding/trim, re-caulk joints, prime and paint to match.', false, 230),
  ('ext_entry_door', 'exterior', 'Entry & Siding', 'Front & back entry doors',
   'Door dragging, deadbolt not throwing fully, damaged jamb, worn threshold?',
   'Adjust exterior door and jamb, reset strike, replace threshold and weatherstripping.', true, 240),
  ('ext_deck', 'exterior', 'Decks, Porches & Fences', 'Deck & porch boards',
   'Walk it. Springy or split boards, protruding fasteners, rot at the ledger and posts?',
   'Replace damaged deck boards, re-secure loose fasteners, and seal the replaced boards.', true, 250),
  ('ext_deck_rail', 'exterior', 'Decks, Porches & Fences', 'Deck & porch railings',
   'Push hard on every railing section. Loose posts, wide baluster gaps, rot at the base?',
   'Re-secure or rebuild railing sections and posts to a solid connection.', true, 260),
  ('ext_fence_gate', 'exterior', 'Decks, Porches & Fences', 'Fence & gates',
   'Leaning panels, dragging gates, failed hardware, rotted posts at grade?',
   'Repair the fence section, re-hang the gate with new hardware, and reset the loose posts.', false, 270),
  ('ext_weatherproofing', 'exterior', 'Grounds & Weatherproofing', 'Exterior sealing & penetrations',
   'Gaps at hose bibs, dryer vents, cable penetrations, foundation-to-siding transitions?',
   'Seal exterior penetrations and gaps with appropriate exterior-grade sealant and trim.', false, 280),
  ('ext_grading_walk', 'exterior', 'Grounds & Weatherproofing', 'Walkways & exterior steps',
   'Uneven or lifted sections, loose step treads, missing handrail at three or more risers?',
   'Repair exterior steps and install/secure handrail.', true, 290)
ON CONFLICT (id) DO NOTHING;

COMMIT;
