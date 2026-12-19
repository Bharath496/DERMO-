UPDATE settings
SET value='["Dermatology consultation"]', updated_at=datetime('now')
WHERE key='services_json';

UPDATE settings
SET value='0', updated_at=datetime('now')
WHERE key='consultation_fee_paise';
