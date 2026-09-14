# Transitioning to Production SaaS

Currently, this application is a **pure client-side prototype**. The browser downloads massive XML/JSON road network files (which can be 50MB+ for large cities), builds a routing graph in memory, and calculates the path. This works beautifully for small areas on powerful laptops, but is a dead end for a commercial mobile app because:
1. Downloading 50MB over a weak 4G connection takes too long and costs data.
2. Building large graphs in a mobile phone browser uses too much RAM, causing the browser to crash (OOM).
3. The free Overpass API is heavily rate-limited and will ban your IP if you send thousands of commercial queries.

To sell this as a real service (like Google Maps or Komoot), you must migrate the heavy lifting to a **Backend Server**. 

Here is the exact architecture you need to build:

## 1. Backend Routing Engine (The Core)
You need to run a dedicated routing engine on a fast cloud server (e.g., AWS EC2 or Hetzner). 
*   **Do not write this in JavaScript.** Routing engines must be written in C++ or Rust for performance.
*   **Recommended Engines:**
    *   **OSRM (Open Source Routing Machine)**: The industry standard. Extremely fast.
    *   **Valhalla**: Built by Mapzen/Tesla. Great for custom costing profiles (e.g., prioritizing narrow *galiyan* or avoiding highways).
    *   **GraphHopper**: Java-based, highly customizable.

**How it works:** You download the raw `.osm.pbf` (OpenStreetMap data) for the entire country/world once a week to your server. You run a script to compile this data into a highly optimized graph format. Your web app simply sends a request: `GET /route?start=lat,lon&end=lat,lon`. The server calculates the path in 10 milliseconds and returns just the coordinates.

## 2. API Gateway & Monetization
Since you are selling this as a service, you need to protect your backend.
*   **Auth:** Implement Firebase Auth or Auth0. Users must log in.
*   **API Gateway:** Use Cloudflare or AWS API Gateway to rate-limit users.
*   **Billing:** Integrate Stripe. Give users 5 free searches a day, then charge a $5/month subscription for unlimited "Gali Routing". 

## 3. The Frontend App (React Native / PWA)
The browser app we built is a great start. To commercialize it:
*   **Turn it into a React Native App** or deploy it to the App Store using Expo. Users trust apps they can download from the App Store.
*   The app's only job will be rendering the map (using Mapbox GL JS instead of Leaflet for buttery smooth 60fps vector graphics) and displaying the route it gets from your backend.

## 4. Custom Routing Profile
Your unique selling point is "True shortest routes through every gali". Standard OSRM prioritizes highways and main roads. You will need to write a **custom Lua profile** (if using OSRM) or a **custom Costing Model** (if using Valhalla) that removes the penalty for narrow streets, residential roads, and footpaths, ensuring your engine mathematically forces the absolute shortest distance regardless of road size.

## Summary Checklist for Production:
- [ ] Rent a Linux Server (e.g., DigitalOcean Droplet, 8GB RAM).
- [ ] Install Docker and run OSRM/Valhalla.
- [ ] Download India `.osm.pbf` data from Geofabrik.
- [ ] Write a custom routing profile to favor narrow streets.
- [ ] Set up a Node.js/Express proxy server to handle Stripe subscriptions and rate-limiting.
- [ ] Update this frontend to call your new API instead of Overpass.
- [ ] Publish to Vercel (Web) and App Store (React Native/Expo).
