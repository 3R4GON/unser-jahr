-- Fotos ohne Ort einmal neu prüfen: jetzt wird auch XMP gelesen (Nachtrag läuft beim Start)
UPDATE `photos` SET `geo_checked` = 0 WHERE `lat` IS NULL;
