    location ^~ /api/ecs-live/ { return 404; }

    location ~ "^/api/rooms/ec5b1204[0-9a-f]{16}/(?:input|stream|leave|pause)$" {
        client_max_body_size 128k;
        resolver 127.0.0.11 valid=15s ipv6=off;
        set $ong_realtime ong-realtime:8770;
        proxy_pass http://$ong_realtime;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $ong_upgrade_connection;
        proxy_buffering off;
        proxy_connect_timeout 2s;
        proxy_read_timeout 65s;
        access_log off;
    }
