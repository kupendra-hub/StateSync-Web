"use strict";

const CACHE_NAME = "statesync-shell-day5-v1";

const APP_SHELL = [

    "/",
    "/index.html",
    "/style.css",
    "/app.js",
    "/storage.js",
    "/login.html",
    "/login.js",
    "/socket.io/socket.io.js"

];


// ======================================
// 1. INSTALL SERVICE WORKER
// ======================================

self.addEventListener("install", event => {

    event.waitUntil(

        (async () => {

            const cache = await caches.open(
                CACHE_NAME
            );

            const requests = APP_SHELL.map(path =>

                new Request(path, {
                    cache: "reload"
                })

            );

            await cache.addAll(requests);

            await self.skipWaiting();

        })()

    );

});


// ======================================
// 2. REMOVE PREVIOUS APPLICATION CACHE
// ======================================

self.addEventListener("activate", event => {

    event.waitUntil(

        (async () => {

            const keys = await caches.keys();

            for (const key of keys) {

                if (

                    key.startsWith("statesync-shell-") &&

                    key !== CACHE_NAME

                ) {

                    await caches.delete(key);

                }

            }

            await self.clients.claim();

        })()

    );

});


// ======================================
// 3. NETWORK FIRST, CACHE FALLBACK
// ======================================

self.addEventListener("fetch", event => {

    const request = event.request;

    const url = new URL(request.url);


    // Never cache API requests or writes

    if (

        request.method !== "GET" ||

        url.origin !== self.location.origin ||

        url.pathname.startsWith("/api/")

    ) {

        return;

    }


    // Cache only known application files

    if (!APP_SHELL.includes(url.pathname)) {

        return;

    }


    event.respondWith(

        (async () => {

            const cache = await caches.open(
                CACHE_NAME
            );

            try {

                const response = await fetch(request);

                if (response.ok) {

                    await cache.put(

                        url.pathname,

                        response.clone()

                    );

                }

                return response;

            } catch (error) {

                const cachedResponse = await cache.match(

                    url.pathname

                );

                return cachedResponse || Response.error();

            }

        })()

    );

});