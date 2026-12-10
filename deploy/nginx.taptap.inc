    # Cookie-isolated bearer-only H5 API. Never enable credentialed CORS.
    location = /taptap-cover.html {
        root /srv/ong-static;
        add_header Cache-Control "no-store" always;
    }
    location ^~ /taptap-api/ecs-live/ { return 404; }

    location /taptap-api/ {
        client_max_body_size 128k;
        add_header Access-Control-Allow-Origin "*" always;
        add_header Access-Control-Allow-Methods "GET, POST, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization" always;
        add_header Access-Control-Max-Age "600" always;
        add_header Cache-Control "no-store" always;
        if ($request_method = OPTIONS) { return 204; }
        rewrite ^/taptap-api/(.*)$ /api/$1 break;
        proxy_http_version 1.1;
        proxy_set_header Origin "";
        proxy_set_header Cookie "";
        proxy_hide_header Set-Cookie;
        proxy_set_header Authorization $http_authorization;
        proxy_set_header X-Ong-Ecs-Proof "";
        proxy_set_header CF-Connecting-IP "";
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $ong_upgrade_connection;
        proxy_connect_timeout 3s;
        proxy_read_timeout 75s;
        proxy_buffering off;
        proxy_pass http://ong_account_pool;
    }

    location ~ ^/taptap-api/(login|recovery/reset)$ {
        client_max_body_size 128k;
        add_header Access-Control-Allow-Origin "*" always;
        add_header Access-Control-Allow-Methods "GET, POST, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization" always;
        add_header Access-Control-Max-Age "600" always;
        add_header Cache-Control "no-store" always;
        if ($request_method = OPTIONS) { return 204; }
        rewrite ^/taptap-api/(.*)$ /api/$1 break;
        proxy_http_version 1.1;
        proxy_set_header Origin "";
        proxy_set_header Cookie "";
        proxy_hide_header Set-Cookie;
        proxy_set_header Authorization $http_authorization;
        proxy_set_header X-Ong-Ecs-Proof "";
        proxy_set_header CF-Connecting-IP "";
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $ong_upgrade_connection;
        proxy_connect_timeout 3s;
        proxy_read_timeout 75s;
        proxy_buffering off;
        proxy_pass http://ip-legacy:8769;
    }

    location ~ "^/taptap-api/rooms/ec5b1204[0-9a-f]{16}/(?:input|stream|leave|pause)$" {
        set $ong_taptap_realtime ong-realtime:8770;
        client_max_body_size 128k;
        add_header Access-Control-Allow-Origin "*" always;
        add_header Access-Control-Allow-Methods "GET, POST, OPTIONS" always;
        add_header Access-Control-Allow-Headers "Content-Type, Authorization" always;
        add_header Access-Control-Max-Age "600" always;
        add_header Cache-Control "no-store" always;
        if ($request_method = OPTIONS) { return 204; }
        rewrite ^/taptap-api/(.*)$ /api/$1 break;
        proxy_http_version 1.1;
        proxy_set_header Origin "";
        proxy_set_header Cookie "";
        proxy_hide_header Set-Cookie;
        proxy_set_header Authorization $http_authorization;
        proxy_set_header X-Ong-Ecs-Proof "";
        proxy_set_header CF-Connecting-IP "";
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $ong_upgrade_connection;
        proxy_connect_timeout 3s;
        proxy_read_timeout 75s;
        proxy_buffering off;
        resolver 127.0.0.11 valid=15s ipv6=off;
        proxy_pass http://$ong_taptap_realtime;
        access_log off;
    }

