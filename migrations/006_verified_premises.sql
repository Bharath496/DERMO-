UPDATE settings SET value='725B, First Floor, SR Complex, above South Indian Bank, Avinashi Road, Coimbatore - 641018' WHERE key='clinic_address';
UPDATE settings SET value='verified' WHERE key='location_status';
UPDATE settings SET value='Clinic premises and map pin supplied by an authorised clinic representative.' WHERE key='location_note';
INSERT INTO settings(key,value) VALUES('location_latitude','11.008962631225586') ON CONFLICT(key) DO UPDATE SET value=excluded.value;
INSERT INTO settings(key,value) VALUES('location_longitude','76.97992706298828') ON CONFLICT(key) DO UPDATE SET value=excluded.value;
