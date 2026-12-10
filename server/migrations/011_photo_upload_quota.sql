CREATE TABLE photo_upload_reservations (
    upload_day DATE NOT NULL,
    client_ip INET NOT NULL,
    photo_id UUID NOT NULL,
    PRIMARY KEY (upload_day, client_ip, photo_id)
);
