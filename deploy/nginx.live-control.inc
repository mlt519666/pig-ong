    location ^~ /api/ecs-live/ {
        client_max_body_size 128k;
        proxy_pass https://ong_live_pool;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host pig-ong-ip-relay.pages.dev;
        proxy_set_header Origin "";
        include /etc/nginx/ong-relay.inc;
        proxy_ssl_server_name on;
        proxy_ssl_name pig-ong-ip-relay.pages.dev;
        proxy_ssl_verify on;
        proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
        proxy_ssl_verify_depth 3;
        proxy_connect_timeout 4s;
        proxy_read_timeout 12s;
    }
