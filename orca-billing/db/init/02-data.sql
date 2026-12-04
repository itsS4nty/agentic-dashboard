-- Sample data: September 2026. Generated from the JSON files in data/.

INSERT INTO customers (id, name) VALUES ('horno-real', 'Panaderías Horno Real');
INSERT INTO customers (id, name) VALUES ('forn-del-barri', 'Forn del Barri');
INSERT INTO customers (id, name) VALUES ('pan-de-pueblo', 'Pan de Pueblo');
INSERT INTO sites (id, customer_id, name) VALUES ('hr-centro', 'horno-real', 'Centro');
INSERT INTO sites (id, customer_id, name) VALUES ('hr-ruzafa', 'horno-real', 'Ruzafa');
INSERT INTO sites (id, customer_id, name) VALUES ('hr-campanar', 'horno-real', 'Campanar');
INSERT INTO sites (id, customer_id, name) VALUES ('hr-benimaclet', 'horno-real', 'Benimaclet');
INSERT INTO sites (id, customer_id, name) VALUES ('hr-cabanyal', 'horno-real', 'Cabanyal');
INSERT INTO sites (id, customer_id, name) VALUES ('hr-patraix', 'horno-real', 'Patraix');
INSERT INTO sites (id, customer_id, name) VALUES ('fb-gracia', 'forn-del-barri', 'Gràcia');
INSERT INTO sites (id, customer_id, name) VALUES ('fb-sants', 'forn-del-barri', 'Sants');
INSERT INTO sites (id, customer_id, name) VALUES ('fb-poblenou', 'forn-del-barri', 'Poblenou');
INSERT INTO sites (id, customer_id, name) VALUES ('pp-alcala', 'pan-de-pueblo', 'Alcalá');
INSERT INTO sites (id, customer_id, name) VALUES ('pp-getafe', 'pan-de-pueblo', 'Getafe');
INSERT INTO sites (id, customer_id, name) VALUES ('pp-mostoles', 'pan-de-pueblo', 'Móstoles');

INSERT INTO categories (id, name, vat_rate) VALUES ('licences', 'Software licences', 21);
INSERT INTO categories (id, name, vat_rate) VALUES ('maintenance', 'Equipment maintenance', 21);
INSERT INTO categories (id, name, vat_rate) VALUES ('support', 'Support and assistance', 21);
INSERT INTO categories (id, name, vat_rate) VALUES ('connectivity', 'Connectivity', 21);
INSERT INTO categories (id, name, vat_rate) VALUES ('hardware', 'Point-of-sale equipment', 21);
INSERT INTO categories (id, name, vat_rate) VALUES ('consumables', 'Shop consumables', 21);
INSERT INTO categories (id, name, vat_rate) VALUES ('training', 'Training', 21);
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('LIC-POS', 'POS software licence', 'licences', 'store/month');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('LIC-BKH', 'Bakehouse and production module licence', 'licences', 'month');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('LIC-LOY', 'Loyalty module licence', 'licences', 'store/month');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('MNT-POS', 'POS equipment maintenance', 'maintenance', 'store/month');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('SUP-PRE', '7-day premium support', 'support', 'store/month');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('SUP-STD', 'Standard weekday support', 'support', 'store/month');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('CON-4G', '4G backup connectivity', 'connectivity', 'store/month');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('VIS-TECH', 'Out-of-contract technician visit', 'maintenance', 'visit');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('HW-PAY', 'Android payment terminal with printer', 'hardware', 'unit');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('HW-PRN', 'Thermal receipt printer', 'hardware', 'unit');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('PAP-THM', '80 mm thermal paper (box of 50 rolls)', 'consumables', 'box');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('LBL-ALG', 'Allergen labels (roll of 1,000)', 'consumables', 'roll');
INSERT INTO catalog (sku, name, category_id, unit) VALUES ('TRN-HR', 'On-site training', 'training', 'hour');

INSERT INTO contracts (id, customer_id, number, signed_on, valid_until, billing_terms, payment_terms, service_scope, discount_policy)
VALUES (1, 'horno-real', 'CT-HR-2024-017', '2024-03-01', '2027-02-28', 'Monthly fees billed in arrears, one invoice per shop. Orders and visits are invoiced on delivery.', 'Bank transfer within 30 days', 'Point-of-sale software for bakeries, maintenance and support of the sales equipment installed in the shop (POS, payment terminals, receipt printers and router), supply of shop consumables and training in the use of the software. Does not include bakehouse machinery (ovens, proofing chambers, mixers) or weighing scales.', 'The contract does not provide for discounts. Any discount or rebate requires a written agreement signed by both parties.');
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'LIC-POS', 39);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'LIC-BKH', 59);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'MNT-POS', 24);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'SUP-PRE', 18);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'VIS-TECH', 65);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'HW-PAY', 289);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'HW-PRN', 149);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'PAP-THM', 32);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'LBL-ALG', 14.5);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (1, 'TRN-HR', 45);
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-centro', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-ruzafa', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-campanar', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-benimaclet', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-cabanyal', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-patraix', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-centro', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-ruzafa', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-campanar', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-benimaclet', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-cabanyal', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-patraix', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-centro', 'SUP-PRE');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-ruzafa', 'SUP-PRE');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-campanar', 'SUP-PRE');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-benimaclet', 'SUP-PRE');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-cabanyal', 'SUP-PRE');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-patraix', 'SUP-PRE');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (1, 'hr-centro', 'LIC-BKH');
INSERT INTO contracts (id, customer_id, number, signed_on, valid_until, billing_terms, payment_terms, service_scope, discount_policy)
VALUES (2, 'forn-del-barri', 'CT-FB-2025-004', '2025-01-15', '2027-01-14', 'Monthly fees billed in arrears, one invoice per shop. Orders and visits are invoiced on delivery.', 'Direct debit at 15 days', 'Point-of-sale software for bakeries, maintenance and support of the sales equipment installed in the shop (POS, payment terminals, receipt printers and router), supply of shop consumables and training in the use of the software. Does not include bakehouse machinery (ovens, proofing chambers, mixers) or weighing scales.', 'The contract does not provide for discounts. Any discount or rebate requires a written agreement signed by both parties.');
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (2, 'LIC-POS', 42);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (2, 'MNT-POS', 26);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (2, 'SUP-STD', 12);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (2, 'CON-4G', 13);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (2, 'VIS-TECH', 70);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (2, 'HW-PAY', 299);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (2, 'PAP-THM', 34);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (2, 'LBL-ALG', 15);
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-gracia', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-sants', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-poblenou', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-gracia', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-sants', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-poblenou', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-gracia', 'SUP-STD');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-sants', 'SUP-STD');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-poblenou', 'SUP-STD');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-gracia', 'CON-4G');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-sants', 'CON-4G');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (2, 'fb-poblenou', 'CON-4G');
INSERT INTO contracts (id, customer_id, number, signed_on, valid_until, billing_terms, payment_terms, service_scope, discount_policy)
VALUES (3, 'pan-de-pueblo', 'CT-PP-2025-011', '2025-06-01', '2027-05-31', 'Monthly fees billed in arrears, one invoice per shop. Orders and visits are invoiced on delivery.', 'Bank transfer within 30 days', 'Point-of-sale software for bakeries, maintenance and support of the sales equipment installed in the shop (POS, payment terminals, receipt printers and router), supply of shop consumables and training in the use of the software. Does not include bakehouse machinery (ovens, proofing chambers, mixers) or weighing scales.', 'The contract does not provide for discounts. Any discount or rebate requires a written agreement signed by both parties.');
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'LIC-POS', 40);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'LIC-LOY', 19);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'MNT-POS', 25);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'SUP-STD', 12);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'VIS-TECH', 60);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'HW-PAY', 279);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'HW-PRN', 145);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'PAP-THM', 31.5);
INSERT INTO rates (contract_id, sku, agreed_price) VALUES (3, 'TRN-HR', 42);
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-alcala', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-getafe', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-mostoles', 'LIC-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-alcala', 'LIC-LOY');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-getafe', 'LIC-LOY');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-mostoles', 'LIC-LOY');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-alcala', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-getafe', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-mostoles', 'MNT-POS');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-alcala', 'SUP-STD');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-getafe', 'SUP-STD');
INSERT INTO active_services (contract_id, site_id, sku) VALUES (3, 'pp-mostoles', 'SUP-STD');
SELECT setval('contracts_id_seq', (SELECT max(id) FROM contracts));

INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-01', 'INV-2026-0412', 'horno-real', 'hr-centro', '2026-09-02', '2026-10-02', 'issued', false, 'Consumables order', NULL, 378, 79.38, 457.38);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-01', 1, '80 mm thermal paper (box of 50 rolls)', 'PAP-THM', 10, 32, 21, 320);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-01', 2, 'Allergen labels (roll of 1,000)', 'LBL-ALG', 4, 14.5, 21, 58);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-02', 'INV-2026-0413', 'pan-de-pueblo', 'pp-getafe', '2026-09-02', '2026-10-02', 'issued', false, 'Consumables order', NULL, 189, 39.69, 228.69);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-02', 1, '80 mm thermal paper (box of 50 rolls)', 'PAP-THM', 6, 31.5, 21, 189);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-03', 'INV-2026-0414', 'forn-del-barri', 'fb-gracia', '2026-09-03', '2026-09-18', 'issued', false, 'Consumables order', NULL, 200, 42, 224);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-03', 1, '80 mm thermal paper (box of 50 rolls)', 'PAP-THM', 5, 34, 21, 170);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-03', 2, 'Allergen labels (roll of 1,000)', 'LBL-ALG', 2, 15, 21, 30);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-04', 'INV-2026-0415', 'horno-real', 'hr-ruzafa', '2026-09-04', '2026-10-04', 'issued', false, 'Technician visit', NULL, 65, 13.65, 78.65);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-04', 1, 'Out-of-contract technician visit · cash drawer replacement', 'VIS-TECH', 1, 65, 21, 65);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-05', 'INV-2026-0416', 'pan-de-pueblo', 'pp-alcala', '2026-09-05', '2026-10-05', 'issued', false, 'Equipment supply', NULL, 145, 30.45, 175.45);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-05', 1, 'Thermal receipt printer', 'HW-PRN', 1, 145, 21, 145);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-06', 'INV-2026-0417', 'horno-real', 'hr-campanar', '2026-09-08', '2026-10-08', 'issued', false, 'Payment terminal replacement', NULL, 658, 138.18, 796.18);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-06', 1, 'Android payment terminal with printer', 'HW-PAY', 2, 329, 21, 658);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-07', 'INV-2026-0418', 'forn-del-barri', 'fb-poblenou', '2026-09-08', '2026-09-23', 'issued', false, 'Payment terminal replacement', '20% discount applied at the shop manager''s request because of the payment terminal outages in August. According to the sales representative it was agreed by telephone with management; there is no written record.', 717.6, 150.7, 868.3);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-07', 1, 'Android payment terminal with printer', 'HW-PAY', 3, 299, 21, 897);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-07', 2, '20% commercial discount', 'DISC', 1, -179.4, 21, -179.4);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-08', 'INV-2026-0419', 'horno-real', 'hr-cabanyal', '2026-09-09', '2026-10-09', 'issued', false, 'Consumables order', NULL, 128, 26.88, 154.88);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-08', 1, '80 mm thermal paper (box of 50 rolls)', 'PAP-THM', 4, 32, 21, 128);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-09', 'INV-2026-0420', 'horno-real', 'hr-benimaclet', '2026-09-11', '2026-10-11', 'issued', false, 'Staff training', NULL, 135, 28.35, 163.35);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-09', 1, 'On-site training · new till staff', 'TRN-HR', 3, 45, 21, 135);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-10', 'INV-2026-0421', 'forn-del-barri', 'fb-sants', '2026-09-12', '2026-09-27', 'issued', false, 'Technician visit', NULL, 70, 14.7, 84.7);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-10', 1, 'Out-of-contract technician visit · router offline after building work on the premises', 'VIS-TECH', 1, 70, 21, 70);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-11', 'INV-2026-0422', 'horno-real', 'hr-patraix', '2026-09-15', '2026-10-15', 'issued', false, 'Equipment and consumables supply', NULL, 213, 44.73, 257.73);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-11', 1, 'Thermal receipt printer', 'HW-PRN', 1, 149, 21, 149);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-11', 2, '80 mm thermal paper (box of 50 rolls)', 'PAP-THM', 2, 32, 21, 64);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-12', 'INV-2026-0423', 'pan-de-pueblo', 'pp-getafe', '2026-09-16', '2026-10-16', 'issued', false, 'Staff training', NULL, 168, 35.28, 203.28);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-12', 1, 'On-site training · loyalty module', 'TRN-HR', 4, 42, 21, 168);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-13', 'INV-2026-0424', 'horno-real', 'hr-centro', '2026-09-18', '2026-10-18', 'issued', false, 'Equipment supply', NULL, 298, 62.58, 360.58);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-13', 1, 'Thermal receipt printer · second checkout point', 'HW-PRN', 2, 149, 21, 298);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-14', 'INV-2026-0425', 'forn-del-barri', 'fb-gracia', '2026-09-22', '2026-10-07', 'issued', false, 'Consumables order', NULL, 90, 18.9, 108.9);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-14', 1, 'Allergen labels (roll of 1,000)', 'LBL-ALG', 6, 15, 21, 90);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-15', 'INV-2026-0426', 'pan-de-pueblo', 'pp-mostoles', '2026-09-23', '2026-10-23', 'issued', false, 'Consumables order', NULL, 94.5, 19.85, 114.35);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-15', 1, '80 mm thermal paper (box of 50 rolls)', 'PAP-THM', 3, 31.5, 21, 94.5);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-16', 'DRAFT-2609-01', 'horno-real', 'hr-patraix', '2026-09-24', '2026-10-24', 'draft', false, 'Staff training', NULL, 360, 36, 396);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-16', 1, 'On-site training · shop opening', 'TRN-HR', 8, 45, 10, 360);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-17', 'DRAFT-2609-02', 'pan-de-pueblo', 'pp-mostoles', '2026-09-26', '2026-10-26', 'draft', false, 'Consumables order', NULL, 252, 52.92, 304.92);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-17', 1, '80 mm thermal paper (box of 50 rolls)', 'PAP-THM', 4, 31.5, 21, 126);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-17', 2, '80 mm thermal paper (box of 50 rolls)', 'PAP-THM', 4, 31.5, 21, 126);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-18', 'DRAFT-2609-03', 'pan-de-pueblo', 'pp-alcala', '2026-09-29', '2026-10-29', 'draft', false, 'Technician visits', NULL, 180, 37.8, 217.8);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-18', 1, 'Out-of-contract technician visit · barcode reader replacement', 'VIS-TECH', 1, 60, 21, 60);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-18', 2, 'Convection oven and proofing chamber inspection (2 visits)', 'VIS-TECH', 2, 60, 21, 120);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-19', 'DRAFT-2609-04', 'horno-real', 'hr-centro', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 140, 29.4, 169.4);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-19', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 39, 21, 39);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-19', 2, 'Bakehouse and production module licence · September 2026', 'LIC-BKH', 1, 59, 21, 59);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-19', 3, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 24, 21, 24);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-19', 4, '7-day premium support · September 2026', 'SUP-PRE', 1, 18, 21, 18);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-20', 'DRAFT-2609-05', 'horno-real', 'hr-ruzafa', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 81, 17.01, 98.01);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-20', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 39, 21, 39);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-20', 2, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 24, 21, 24);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-20', 3, '7-day premium support · September 2026', 'SUP-PRE', 1, 18, 21, 18);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-21', 'DRAFT-2609-06', 'horno-real', 'hr-campanar', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 81, 17.01, 98.01);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-21', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 39, 21, 39);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-21', 2, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 24, 21, 24);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-21', 3, '7-day premium support · September 2026', 'SUP-PRE', 1, 18, 21, 18);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-22', 'DRAFT-2609-07', 'horno-real', 'hr-benimaclet', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 81, 17.01, 98.01);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-22', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 39, 21, 39);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-22', 2, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 24, 21, 24);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-22', 3, '7-day premium support · September 2026', 'SUP-PRE', 1, 18, 21, 18);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-23', 'DRAFT-2609-08', 'horno-real', 'hr-cabanyal', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 81, 17.01, 98.01);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-23', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 39, 21, 39);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-23', 2, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 24, 21, 24);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-23', 3, '7-day premium support · September 2026', 'SUP-PRE', 1, 18, 21, 18);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-24', 'DRAFT-2609-09', 'horno-real', 'hr-patraix', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 81, 17.01, 98.01);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-24', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 39, 21, 39);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-24', 2, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 24, 21, 24);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-24', 3, '7-day premium support · September 2026', 'SUP-PRE', 1, 18, 21, 18);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-25', 'DRAFT-2609-10', 'forn-del-barri', 'fb-gracia', '2026-09-30', '2026-10-15', 'draft', true, 'Monthly fee September 2026', NULL, 93, 19.53, 112.53);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-25', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 42, 21, 42);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-25', 2, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 26, 21, 26);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-25', 3, 'Standard weekday support · September 2026', 'SUP-STD', 1, 12, 21, 12);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-25', 4, '4G backup connectivity · September 2026', 'CON-4G', 1, 13, 21, 13);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-26', 'DRAFT-2609-11', 'forn-del-barri', 'fb-sants', '2026-09-30', '2026-10-15', 'draft', true, 'Monthly fee September 2026', NULL, 80, 16.8, 96.8);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-26', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 42, 21, 42);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-26', 2, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 26, 21, 26);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-26', 3, 'Standard weekday support · September 2026', 'SUP-STD', 1, 12, 21, 12);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-27', 'DRAFT-2609-12', 'forn-del-barri', 'fb-poblenou', '2026-09-30', '2026-10-15', 'draft', true, 'Monthly fee September 2026', NULL, 93, 19.53, 112.53);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-27', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 42, 21, 42);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-27', 2, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 26, 21, 26);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-27', 3, 'Standard weekday support · September 2026', 'SUP-STD', 1, 12, 21, 12);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-27', 4, '4G backup connectivity · September 2026', 'CON-4G', 1, 13, 21, 13);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-28', 'DRAFT-2609-13', 'pan-de-pueblo', 'pp-alcala', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 96, 20.16, 116.16);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-28', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 40, 21, 40);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-28', 2, 'Loyalty module licence · September 2026', 'LIC-LOY', 1, 19, 21, 19);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-28', 3, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 25, 21, 25);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-28', 4, 'Standard weekday support · September 2026', 'SUP-STD', 1, 12, 21, 12);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-29', 'DRAFT-2609-14', 'pan-de-pueblo', 'pp-getafe', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 96, 20.16, 116.16);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-29', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 40, 21, 40);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-29', 2, 'Loyalty module licence · September 2026', 'LIC-LOY', 1, 19, 21, 19);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-29', 3, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 25, 21, 25);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-29', 4, 'Standard weekday support · September 2026', 'SUP-STD', 1, 12, 21, 12);
INSERT INTO invoices (id, number, customer_id, site_id, issue_date, due_date, status, recurring, concept, notes, subtotal, vat_total, total)
VALUES ('inv-30', 'DRAFT-2609-15', 'pan-de-pueblo', 'pp-mostoles', '2026-09-30', '2026-10-30', 'draft', true, 'Monthly fee September 2026', NULL, 96, 20.16, 116.16);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-30', 1, 'POS software licence · September 2026', 'LIC-POS', 1, 40, 21, 40);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-30', 2, 'Loyalty module licence · September 2026', 'LIC-LOY', 1, 19, 21, 19);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-30', 3, 'POS equipment maintenance · September 2026', 'MNT-POS', 1, 25, 21, 25);
INSERT INTO invoice_lines (invoice_id, line_no, description, sku, quantity, unit_price, vat_rate, net_amount) VALUES ('inv-30', 4, 'Standard weekday support · September 2026', 'SUP-STD', 1, 12, 21, 12);
