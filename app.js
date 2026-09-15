/**
 * Ultimate Pathfinder — Main Application Controller
 * Orchestrates: Map ↔ Geocoding ↔ Graph ↔ Pathfinding ↔ Animation
 */

// ── State ──
let map, graph, pathfinder, animator, navEngine;
let startMarker = null, endMarker = null;
let startLatLng = null, endLatLng = null;
let selectedAlgo = 'astar';
let isRunning = false;
let clickMode = 'start'; // alternates: start → stop1 → stop2 ... → end
let intermediateStops = [];     // Array of { latLng, marker, id }
let lastFoundPath = null;       // store the path coords after search
let lastFoundDistance = 0;      // total path distance in meters

// ── DOM refs ──
const $ = (id) => document.getElementById(id);

document.addEventListener('DOMContentLoaded', () => {
    initMap();
    initControls();
    initGeocoding();
    
    // Init Audio Navigation Engine
    navEngine = new NavigationEngine();
    const audioPrefSelect = $('audio-pref');
    if (audioPrefSelect) {
        audioPrefSelect.value = navEngine.prefs.audioDetail;
        audioPrefSelect.addEventListener('change', (e) => {
            navEngine.setPreference('audioDetail', e.target.value);
        });
    }

    // Register Service Worker for PWA
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js')
            .then(reg => console.log('SW Registered', reg))
            .catch(err => console.error('SW Registration failed', err));
    }
});

function initMap() {
    map = L.map('map', {
        center: [28.6139, 77.2090], // Default: Delhi
        zoom: 14,
        zoomControl: false,
        attributionControl: false,
    });

    // Standard OSM tiles with CSS inversion for reliable dark mode without API limits
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap contributors'
    }).addTo(map);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Click to place markers
    map.on('click', (e) => {
        if (isRunning) return;
        placeMarker(e.latlng.lat, e.latlng.lng);
    });

    // Detect user manually panning the map during navigation to disable auto-follow
    map.on('dragstart', () => {
        if (document.body.classList.contains('navigating') && isAutoFollowing) {
            isAutoFollowing = false;
            $('nav-recenter-btn').style.display = 'block';
        }
    });

    // Init animator
    animator = new SearchAnimator(map);

    // Try to get user's location
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                if (!startLatLng) map.setView([pos.coords.latitude, pos.coords.longitude], 14);
            },
            () => {} // silent fail
        );
    }

    // Load saved route from localStorage
    loadSavedRoute();
}

function loadSavedRoute() {
    const saved = localStorage.getItem('pathfinder_last_route');
    if (saved) {
        try {
            const data = JSON.parse(saved);
            
            // Set Start
            if (data.startLatLng) {
                startLatLng = data.startLatLng;
                startMarker = L.circleMarker([startLatLng.lat, startLatLng.lng], {
                    radius: 10, color: '#00ffc8', fillColor: '#00ffc8',
                    fillOpacity: 1, weight: 3, className: 'custom-marker'
                }).addTo(map);
                startMarker.bindTooltip('START', { permanent: true, direction: 'top', className: 'marker-tooltip', offset: [0, -12] });
                $('start-input').value = `${startLatLng.lat.toFixed(5)}, ${startLatLng.lng.toFixed(5)}`;
            }

            // Set Stops
            if (data.intermediateStops && data.intermediateStops.length > 0) {
                data.intermediateStops.forEach(stopData => {
                    const stop = addStop();
                    stop.latLng = stopData.latLng;
                    stop.marker = L.circleMarker([stop.latLng.lat, stop.latLng.lng], {
                        radius: 8, color: '#f39c12', fillColor: '#f39c12',
                        fillOpacity: 1, weight: 3, className: 'custom-marker'
                    }).addTo(map);
                    stop.marker.bindTooltip('STOP', { permanent: true, direction: 'top', className: 'marker-tooltip', offset: [0, -10] });
                    $(`input-${stop.id}`).value = `${stop.latLng.lat.toFixed(5)}, ${stop.latLng.lng.toFixed(5)}`;
                });
            }

            // Set End
            if (data.endLatLng) {
                endLatLng = data.endLatLng;
                endMarker = L.circleMarker([endLatLng.lat, endLatLng.lng], {
                    radius: 10, color: '#ef4444', fillColor: '#ef4444',
                    fillOpacity: 1, weight: 3, className: 'custom-marker'
                }).addTo(map);
                endMarker.bindTooltip('END', { permanent: true, direction: 'top', className: 'marker-tooltip', offset: [0, -12] });
                $('end-input').value = `${endLatLng.lat.toFixed(5)}, ${endLatLng.lng.toFixed(5)}`;
            }

            // Fit map
            if (startLatLng && endLatLng) {
                const group = new L.featureGroup([startMarker, endMarker]);
                map.fitBounds(group.getBounds(), { padding: [50, 50] });
                updateFindButton();
                setStatus('info', 'Loaded previous route. Press FIND PATH.');
            }

        } catch (e) {
            console.error('Failed to load saved route', e);
        }
    }
}

function placeMarker(lat, lng) {
    if (clickMode === 'start') {
        if (startMarker) map.removeLayer(startMarker);
        startLatLng = { lat, lng };
        startMarker = L.circleMarker([lat, lng], {
            radius: 10, color: '#00ffc8', fillColor: '#00ffc8',
            fillOpacity: 1, weight: 3, className: 'custom-marker'
        }).addTo(map);
        startMarker.bindTooltip('START', { permanent: true, direction: 'top',
            className: 'marker-tooltip', offset: [0, -12] });
        $('start-input').value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        
        // Auto-advance clickMode
        if (intermediateStops.length > 0 && !intermediateStops[0].latLng) {
            clickMode = intermediateStops[0].id;
        } else {
            clickMode = 'end';
        }
        setStatus('info', 'Start set. Select next stop.');
    } else if (clickMode === 'end') {
        if (endMarker) map.removeLayer(endMarker);
        endLatLng = { lat, lng };
        endMarker = L.circleMarker([lat, lng], {
            radius: 10, color: '#ef4444', fillColor: '#ef4444',
            fillOpacity: 1, weight: 3, className: 'custom-marker'
        }).addTo(map);
        endMarker.bindTooltip('END', { permanent: true, direction: 'top',
            className: 'marker-tooltip', offset: [0, -12] });
        $('end-input').value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        clickMode = 'start';
        setStatus('success', 'Both points set! Press FIND PATH to begin');
    } else {
        // clickMode is a stop ID
        const stop = intermediateStops.find(s => s.id === clickMode);
        if (stop) {
            if (stop.marker) map.removeLayer(stop.marker);
            stop.latLng = { lat, lng };
            stop.marker = L.circleMarker([lat, lng], {
                radius: 8, color: '#f39c12', fillColor: '#f39c12',
                fillOpacity: 1, weight: 3, className: 'custom-marker'
            }).addTo(map);
            stop.marker.bindTooltip('STOP', { permanent: true, direction: 'top',
                className: 'marker-tooltip', offset: [0, -10] });
            $(`input-${stop.id}`).value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
            
            // Advance to next empty stop, or end
            const nextEmpty = intermediateStops.find(s => !s.latLng);
            clickMode = nextEmpty ? nextEmpty.id : 'end';
        }
    }
    updateFindButton();
}

// Global remove stop function
window.removeStop = function(id) {
    const idx = intermediateStops.findIndex(s => s.id === id);
    if (idx === -1) return;
    const stop = intermediateStops[idx];
    if (stop.marker) map.removeLayer(stop.marker);
    intermediateStops.splice(idx, 1);
    
    // Remove UI elements (wrap and previous connector line)
    const wrap = $(`wrap-${id}`);
    const connector = wrap.previousElementSibling;
    if (connector && connector.classList.contains('connector-line')) {
        connector.remove();
    }
    wrap.remove();
    
    if (clickMode === id) clickMode = 'end';
    updateFindButton();
};

// ── Controls ──
function initControls() {
    // Algorithm selection
    document.querySelectorAll('.algo-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            if (isRunning) return;
            document.querySelectorAll('.algo-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            selectedAlgo = btn.dataset.algo;
        });
    });

    // Speed slider
    const slider = $('speed-slider');
    const speedVal = $('speed-value');
    slider.addEventListener('input', () => {
        const v = parseInt(slider.value);
        speedVal.textContent = v <= 1 ? '1x' : v <= 10 ? v + 'x' : v <= 50 ? v + 'x' : '⚡';
        if (animator) animator.setSpeed(v);
    });

    // Find path button
    $('find-btn').addEventListener('click', findPath);

    // Clear button
    $('clear-btn').addEventListener('click', clearAll);

    // Add Stop button
    $('add-stop-btn').addEventListener('click', () => {
        const id = 'stop-' + Date.now();
        
        const stopHTML = `
            <div class="connector-line"></div>
            <div class="search-input-wrap" id="wrap-${id}">
                <div class="dot" style="background:#f39c12; box-shadow:0 0 8px #f39c12"></div>
                <input type="text" id="input-${id}" placeholder="Stop — click map or type" autocomplete="off">
                <button class="remove-stop-btn" onclick="removeStop('${id}')" title="Remove stop" style="background:none;border:none;color:var(--text-dim);cursor:pointer;font-size:14px;padding:4px">✕</button>
                <div class="autocomplete-list" id="autocomplete-${id}"></div>
            </div>
        `;
        
        $('stops-container').insertAdjacentHTML('beforeend', stopHTML);
        
        intermediateStops.push({
            id: id,
            latLng: null,
            marker: null
        });
        
        // When clicking the new input, switch map click mode to this stop
        $(`input-${id}`).addEventListener('focus', () => {
            clickMode = id;
        });

        // Wire up geocoding autocomplete
        if (window.setupAutocomplete) {
            window.setupAutocomplete(`input-${id}`, `autocomplete-${id}`, (lat, lon) => {
                const stopObj = intermediateStops.find(s => s.id === id);
                if (stopObj) {
                    stopObj.latLng = { lat, lng: lon };
                    if (stopObj.marker) map.removeLayer(stopObj.marker);
                    
                    stopObj.marker = L.circleMarker([lat, lon], {
                        radius: 10, color: '#f39c12', fillColor: '#f39c12',
                        fillOpacity: 1, weight: 3
                    }).addTo(map);
                    stopObj.marker.bindTooltip('STOP', { permanent: true, direction: 'top', offset: [0, -12] });
                    updateFindButton();
                }
            });
        }

        updateFindButton();
    });

    // Locate Me button
    $('locate-me-btn').addEventListener('click', () => {
        if (!navigator.geolocation) return;
        $('start-input').value = 'Locating...';
        navigator.geolocation.getCurrentPosition((pos) => {
            const { latitude: lat, longitude: lon } = pos.coords;
            
            // Set point on map
            startLatLng = { lat, lng: lon };
            if (startMarker) map.removeLayer(startMarker);
            startMarker = L.circleMarker([lat, lon], {
                radius: 10, color: '#00ffc8', fillColor: '#00ffc8',
                fillOpacity: 1, weight: 3
            }).addTo(map);
            startMarker.bindTooltip('START', { permanent: true, direction: 'top', offset: [0, -12] });
            
            $('start-input').value = `Current Location (${lat.toFixed(4)}, ${lon.toFixed(4)})`;
            map.setView([lat, lon], 15);
            clickMode = 'end';
            updateFindButton();
        }, () => {
            $('start-input').value = '';
            setStatus('error', 'Location access denied');
        });
    });

    // Toggle Nodes button
    $('toggle-nodes-btn').addEventListener('click', (e) => {
        if (!animator) return;
        const isVisible = animator.toggleNodes();
        e.target.textContent = isVisible ? '👁 Hide Nodes' : '👁 Show Nodes';
    });

    // Toggle panel (mobile)
    $('toggle-panel').addEventListener('click', () => {
        $('control-panel').classList.toggle('collapsed');
    });

    // Navigation Recenter
    $('nav-recenter-btn').addEventListener('click', () => {
        isAutoFollowing = true;
        $('nav-recenter-btn').style.display = 'none';
        if (navMarker) {
            const ll = navMarker.getLatLng();
            const point = map.project(ll, map.getZoom());
            point.y -= map.getSize().y / 6;
            const offsetLatLng = map.unproject(point, map.getZoom());
            map.flyTo(offsetLatLng, 17, { duration: 0.5 });
        }
    });

    // Manual Reroute
    $('nav-reroute-btn').addEventListener('click', () => {
        if (!isRunning && navMarker) {
            const ll = navMarker.getLatLng();
            // Stop the current navigation gracefully
            if (navWatchId) navigator.geolocation.clearWatch(navWatchId);
            
            // Set the start marker to their exact GPS location
            startLatLng = { lat: ll.lat, lng: ll.lng };
            if (startMarker) startMarker.setLatLng([ll.lat, ll.lng]);
            $('start-input').value = `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}`;
            
            // Trigger a brand new path search
            $('nav-status').textContent = 'Rerouting...';
            $('nav-status').style.color = 'inherit';
            $('nav-reroute-btn').style.display = 'none';
            
            findPath().then(() => {
                startNavigation();
                if (navEngine) navEngine.speak({ type: 'reroute', text: 'Off route. Recalculating new route.' }, 'imminent');
            });
        }
    });
}

// ── Geocoding (Nominatim) ──
let geocodeDebounceTimer;
window.setupAutocomplete = function(inputId, listId, setPoint) {
    const input = $(inputId);
    const list = $(listId);
    if (!input || !list) return;

    input.addEventListener('input', () => {
        clearTimeout(geocodeDebounceTimer);
        const q = input.value.trim();
        if (q.length < 3) { list.classList.remove('visible'); return; }

        // Show buffering indicator immediately
        list.innerHTML = `<div class="autocomplete-item" style="color:var(--text-dim); text-align:center;"><i>Searching...</i></div>`;
        list.classList.add('visible');

        geocodeDebounceTimer = setTimeout(async () => {
            try {
                let results = [];
                
                // 1. Primary API: Nominatim
                const urlNom = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}&limit=5&addressdetails=1`;
                const resNom = await fetch(urlNom, { headers: { 'User-Agent': 'UltimatePathfinder/1.0' } });
                
                if (resNom.ok) {
                    const dataNom = await resNom.json();
                    results = dataNom.map(item => ({
                        name: item.display_name,
                        lat: parseFloat(item.lat),
                        lon: parseFloat(item.lon)
                    }));
                }

                // 2. Fallback API: Photon (if 1 or 0 results)
                if (results.length <= 1) {
                    const urlPhoton = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5`;
                    const resPhoton = await fetch(urlPhoton);
                    if (resPhoton.ok) {
                        const dataPhoton = await resPhoton.json();
                        
                        dataPhoton.features.forEach(f => {
                            const props = f.properties;
                            // Build a readable display name
                            const parts = [props.name, props.street, props.city || props.town, props.state, props.country].filter(Boolean);
                            const displayName = Array.from(new Set(parts)).join(', ');
                            
                            // Prevent duplicates
                            if (!results.find(r => r.name === displayName)) {
                                results.push({
                                    name: displayName,
                                    lat: f.geometry.coordinates[1], // Photon uses [lon, lat]
                                    lon: f.geometry.coordinates[0]
                                });
                            }
                        });
                    }
                }

                // Display final results
                list.innerHTML = '';
                if (results.length === 0) {
                    list.innerHTML = `<div class="autocomplete-item" style="color:var(--danger); text-align:center;">No results found</div>`;
                    return;
                }

                // Slice to max 5 items to keep UI clean
                results.slice(0, 5).forEach(item => {
                    const div = document.createElement('div');
                    div.className = 'autocomplete-item';
                    div.textContent = item.name;
                    div.addEventListener('click', () => {
                        input.value = item.name;
                        list.classList.remove('visible');
                        setPoint(item.lat, item.lon);
                        map.setView([item.lat, item.lon], 14);
                    });
                    list.appendChild(div);
                });
            } catch (e) {
                console.error('Geocoding error:', e);
                list.innerHTML = `<div class="autocomplete-item" style="color:var(--danger); text-align:center;">Search failed. Try again.</div>`;
            }
        }, 400); // reduced debounce for snappier feel
    });

    // Close dropdown on outside click
    document.addEventListener('click', (e) => {
        if (!input.contains(e.target) && !list.contains(e.target)) {
            list.classList.remove('visible');
        }
    });
};

function initGeocoding() {
    setupAutocomplete('start-input', 'start-autocomplete', (lat, lon) => {
        startLatLng = { lat, lng: lon };
        if (startMarker) map.removeLayer(startMarker);
        startMarker = L.circleMarker([lat, lon], {
            radius: 10, color: '#00ffc8', fillColor: '#00ffc8',
            fillOpacity: 1, weight: 3
        }).addTo(map);
        startMarker.bindTooltip('START', { permanent: true, direction: 'top', offset: [0, -12] });
        updateFindButton();
    });

    setupAutocomplete('end-input', 'end-autocomplete', (lat, lon) => {
        endLatLng = { lat, lng: lon };
        if (endMarker) map.removeLayer(endMarker);
        endMarker = L.circleMarker([lat, lon], {
            radius: 10, color: '#ff0055', fillColor: '#ff0055',
            fillOpacity: 1, weight: 3
        }).addTo(map);
        endMarker.bindTooltip('END', { permanent: true, direction: 'top', offset: [0, -12] });
        updateFindButton();
    });
}

// ── Main Pathfinding Flow ──
async function findPath() {
    if (!startLatLng || !endLatLng || isRunning) return;
    
    // Gather all valid points in order
    const allPoints = [startLatLng];
    intermediateStops.forEach(stop => {
        if (stop.latLng) allPoints.push(stop.latLng);
    });
    allPoints.push(endLatLng);

    isRunning = true;
    $('find-btn').disabled = true;
    $('result-section').style.display = 'none';
    animator.clear();

    try {
        // Step 1: Download road network
        showLoading('Downloading complete road network from OpenStreetMap...');
        graph = new RoadGraph();

        const bbox = RoadGraph.calculateBBox(allPoints, 0.35);

        // Show bbox on map
        const bboxRect = L.rectangle(
            [[bbox.south, bbox.west], [bbox.north, bbox.east]],
            { color: 'rgba(0, 255, 200, 0.3)', weight: 1, fillOpacity: 0.05, dashArray: '8 4' }
        ).addTo(map);

        map.fitBounds([[bbox.south, bbox.west], [bbox.north, bbox.east]], { padding: [50, 50] });

        const stats = await graph.fetchRoadNetwork(bbox, (stage, msg) => {
            updateLoadingText(msg);
        });

        hideLoading();
        setStatus('info', `Network loaded: ${stats.nodeCount.toLocaleString()} nodes, ${stats.edgeCount.toLocaleString()} edges`);

        // Step 2: Snap all points to nearest graph nodes
        const snappedNodes = [];
        for (const pt of allPoints) {
            const snap = graph.findClosestNode(pt.lat, pt.lng);
            if (!snap.nodeId) {
                setStatus('error', 'Could not snap one of the points to the road network.');
                isRunning = false;
                $('find-btn').disabled = false;
                map.removeLayer(bboxRect);
                return;
            }
            snappedNodes.push(snap.nodeId);
        }

        // Update stat cards
        $('stat-nodes').textContent = stats.nodeCount.toLocaleString();
        $('stat-edges').textContent = stats.edgeCount.toLocaleString();
        $('stat-explored').textContent = '0';
        $('stat-percent').textContent = '0%';

        // Step 3: Run pathfinding with animation across all segments
        pathfinder = new PathFinder(graph);
        const speed = parseInt($('speed-slider').value) || 50;
        
        let totalDistance = 0;
        let totalExplored = 0;
        let fullPath = [];
        let finalStep = null;

        setStatus('info', `Routing ${snappedNodes.length - 1} segment(s)...`);

        for (let i = 0; i < snappedNodes.length - 1; i++) {
            let gen;
            switch (selectedAlgo) {
                case 'dijkstra': gen = pathfinder.dijkstra(snappedNodes[i], snappedNodes[i+1]); break;
                case 'astar': gen = pathfinder.astar(snappedNodes[i], snappedNodes[i+1]); break;
                case 'bidirectional': gen = pathfinder.bidirectionalAstar(snappedNodes[i], snappedNodes[i+1]); break;
            }

            const segmentResult = await animator.animate(gen, (step) => {
                if (step.type === 'explore') {
                    if (step.nodesExplored % 20 === 0) {
                        $('stat-explored').textContent = (totalExplored + step.nodesExplored).toLocaleString();
                        const percent = Math.min(Math.round(((i + (step.percentSearched / 100)) / (snappedNodes.length - 1)) * 100), 100);
                        $('stat-percent').textContent = percent + '%';
                        $('progress-fill').style.width = percent + '%';
                        $('progress-fill').classList.add('active');
                        $('progress-text').textContent = percent + '%';
                    }
                } else if (step.type === 'path') {
                    totalDistance += step.distance;
                    totalExplored += step.nodesExplored;
                    if (i === 0) {
                        fullPath = step.path;
                    } else {
                        fullPath = fullPath.concat(step.path.slice(1));
                    }
                    
                    finalStep = {
                        type: 'path',
                        path: fullPath,
                        distance: totalDistance,
                        nodesExplored: totalExplored,
                        elapsed: step.elapsed,
                        algorithm: step.algorithm,
                        percentSearched: Math.round((totalExplored / stats.nodeCount) * 100)
                    };
                } else if (step.type === 'no_path') {
                    setStatus('error', `No path found for segment ${i + 1}!`);
                    $('progress-fill').classList.remove('active');
                    throw new Error('Segment unroutable');
                }
            }, speed, i > 0); // i > 0 means keepPrevious is true for segments after the first
        }

        if (finalStep) {
            animator.clear(); // Clear all individual segment lines and dots
            animator._addPathPolyline(finalStep.path); // Draw one unified solid line
            
            // Save path globally
            lastFoundPath = finalStep.path;
            lastFoundDistance = finalStep.distance;
            
            // Save to localStorage so route persists across reloads
            localStorage.setItem('pathfinder_last_route', JSON.stringify({
                startLatLng,
                endLatLng,
                intermediateStops: intermediateStops.map(s => ({ id: s.id, latLng: s.latLng }))
            }));

            // Generate audio turn-by-turn instructions
            if (navEngine) navEngine.generateInstructions(finalStep.path, graph);
            
            showResult(finalStep);
        }

        // Cleanup
        setTimeout(() => {
            try { map.removeLayer(bboxRect); } catch(e) {}
        }, 2000);

    } catch (err) {
        hideLoading();
        console.error(err);
        setStatus('error', `Error: ${err.message}`);
    }

    isRunning = false;
    $('find-btn').disabled = false;
}

function showResult(step) {
    $('progress-fill').classList.remove('active');
    $('progress-fill').style.width = '100%';
    $('stat-explored').textContent = step.nodesExplored.toLocaleString();
    $('stat-percent').textContent = step.percentSearched + '%';
    $('elapsed-time').textContent = (step.elapsed / 1000).toFixed(1) + 's';
    $('progress-text').textContent = '100%';

    // Store path for navigation
    lastFoundPath = step.path;
    lastFoundDistance = step.distance;

    // Show result card
    const section = $('result-section');
    section.style.display = 'block';
    section.classList.add('fade-in');

    const distKm = (step.distance / 1000);
    if (distKm >= 1) {
        $('result-dist').innerHTML = distKm.toFixed(2) + ' <span>km</span>';
    } else {
        $('result-dist').innerHTML = Math.round(step.distance) + ' <span>meters</span>';
    }

    $('result-algo').textContent = step.algorithm;
    $('result-explored').textContent = step.nodesExplored.toLocaleString() + ' nodes';
    $('result-time').textContent = (step.elapsed / 1000).toFixed(2) + 's';

    // Straight line comparison
    if (startLatLng && endLatLng) {
        const straight = RoadGraph.haversine(startLatLng.lat, startLatLng.lng, endLatLng.lat, endLatLng.lng);
        const ratio = (step.distance / straight).toFixed(2);
        $('result-straight').textContent = (straight / 1000).toFixed(2) + ' km (×' + ratio + ' actual)';
    }

    // Show result actions (Start Journey & Toggle Nodes)
    $('result-actions').style.display = 'flex';
    $('toggle-nodes-btn').textContent = '👁 Show Nodes';

    setStatus('success', `Shortest path found: ${distKm >= 1 ? distKm.toFixed(2) + ' km' : Math.round(step.distance) + ' m'} — explored ${step.percentSearched}% of the network`);
}

// ── Helpers ──
function clearAll() {
    if (isRunning) {
        animator.stop();
        isRunning = false;
    }
    if (isNavigating) endNavigation();
    animator.clear();
    if (startMarker) { map.removeLayer(startMarker); startMarker = null; }
    if (endMarker) { map.removeLayer(endMarker); endMarker = null; }
    
    intermediateStops.forEach(stop => {
        if (stop.marker) map.removeLayer(stop.marker);
    });
    intermediateStops = [];
    $('stops-container').innerHTML = '';
    
    startLatLng = null;
    endLatLng = null;
    lastFoundPath = null;
    lastFoundDistance = 0;
    clickMode = 'start';
    $('start-input').value = '';
    $('end-input').value = '';
    $('stat-nodes').textContent = '—';
    $('stat-edges').textContent = '—';
    $('stat-explored').textContent = '0';
    $('stat-percent').textContent = '0%';
    $('progress-fill').style.width = '0%';
    $('progress-fill').classList.remove('active');
    $('elapsed-time').textContent = '0s';
    $('progress-text').textContent = '0%';
    $('result-section').style.display = 'none';
    $('status-bar').style.display = 'none';
    $('result-actions').style.display = 'none';
    updateFindButton();
}

function updateFindButton() {
    $('find-btn').disabled = !(startLatLng && endLatLng);
}

function setStatus(type, msg) {
    const bar = $('status-bar');
    bar.className = 'status-banner ' + type;
    bar.innerHTML = (type === 'info' ? '<div class="spinner"></div>' : type === 'success' ? '✓' : '✕') + ' ' + msg;
    bar.style.display = 'flex';
}

function showLoading(msg) {
    $('loading-overlay').classList.add('visible');
    $('loading-text').textContent = msg;
}

function updateLoadingText(msg) {
    $('loading-text').textContent = msg;
}

function hideLoading() {
    $('loading-overlay').classList.remove('visible');
}

// ── Live Location Tracking ──
let liveWatchId = null;
let liveMarker = null;
let liveAccuracyCircle = null;
let isTracking = false;

function initLiveLocation() {
    const btn = $('live-location-btn');
    btn.addEventListener('click', toggleLiveTracking);
}

function toggleLiveTracking() {
    if (isTracking) {
        stopLiveTracking();
    } else {
        startLiveTracking();
    }
}

function startLiveTracking() {
    if (!navigator.geolocation) {
        setStatus('error', 'Geolocation is not supported by your browser');
        return;
    }

    const btn = $('live-location-btn');
    btn.classList.add('tracking');
    btn.textContent = '📍';
    isTracking = true;

    liveWatchId = navigator.geolocation.watchPosition(
        (pos) => {
            const { latitude: lat, longitude: lng, accuracy } = pos.coords;
            updateLivePosition(lat, lng, accuracy);
        },
        (err) => {
            console.error('Geolocation error:', err);
            setStatus('error', 'Location access denied or unavailable');
            stopLiveTracking();
        },
        {
            enableHighAccuracy: true,
            maximumAge: 2000,
            timeout: 10000,
        }
    );
}

function updateLivePosition(lat, lng, accuracy) {
    // Create or update the blue live dot
    if (!liveMarker) {
        // Accuracy circle
        liveAccuracyCircle = L.circle([lat, lng], {
            radius: accuracy,
            color: 'rgba(0, 255, 200, 0.2)',
            fillColor: 'rgba(0, 255, 200, 0.08)',
            fillOpacity: 1,
            weight: 1,
            interactive: false,
        }).addTo(map);

        // The dot
        liveMarker = L.circleMarker([lat, lng], {
            radius: 8,
            color: '#00ffc8',
            fillColor: '#00ffc8',
            fillOpacity: 1,
            weight: 3,
            opacity: 0.8,
            interactive: false,
        }).addTo(map);

        // Center map on first fix
        map.setView([lat, lng], map.getZoom());
    } else {
        liveMarker.setLatLng([lat, lng]);
        liveAccuracyCircle.setLatLng([lat, lng]);
        liveAccuracyCircle.setRadius(accuracy);
    }

    // Pan to keep user in view
    if (!map.getBounds().contains([lat, lng])) {
        map.panTo([lat, lng]);
    }
}

function stopLiveTracking() {
    if (liveWatchId !== null) {
        navigator.geolocation.clearWatch(liveWatchId);
        liveWatchId = null;
    }

    if (liveMarker) { map.removeLayer(liveMarker); liveMarker = null; }
    if (liveAccuracyCircle) { map.removeLayer(liveAccuracyCircle); liveAccuracyCircle = null; }

    const btn = $('live-location-btn');
    btn.classList.remove('tracking');
    btn.textContent = '📍';
    isTracking = false;
}

// Wire up live location on load
document.addEventListener('DOMContentLoaded', () => {
    initLiveLocation();
    initNavigation();
});

// ═══════════════════════════════════════════════
// ── Navigation Mode (Start Journey) ──
// ═══════════════════════════════════════════════
let isNavigating = false;
let navWatchId = null;
let navMarker = null;
let navAccuracyCircle = null;
let navPathCoords = [];       // full path [{lat,lon}, ...]
let navTotalDist = 0;         // total route distance metres
let navClosestIdx = 0;        // index of closest path point to user
let navStartTime = null;      // when navigation started
let navSpeedSamples = [];     // recent speeds for ETA

function initNavigation() {
    $('start-journey-btn').addEventListener('click', startNavigation);
    $('end-nav-btn').addEventListener('click', endNavigation);
    const avoidBtn = $('avoid-road-btn');
    if (avoidBtn) avoidBtn.addEventListener('click', window.rerouteAvoidCurrent);
}

window.rerouteAvoidCurrent = async function() {
    if (!isNavigating || !graph || !navMarker) return;
    
    // Identify the current segment to block
    if (navClosestIdx < navPathCoords.length - 1) {
        const p1 = navPathCoords[navClosestIdx];
        const p2 = navPathCoords[navClosestIdx + 1];
        
        // Find nodes matching these coords
        const n1 = graph.findClosestNode(p1.lat, p1.lng).nodeId;
        const n2 = graph.findClosestNode(p2.lat, p2.lng).nodeId;
        
        if (n1 && n2) {
            // Block edge n1 -> n2 by setting distance to infinity
            const neighbors = graph.adjacency.get(n1);
            if (neighbors) {
                for (const edge of neighbors) {
                    if (edge.to === n2) edge.distance = Infinity;
                }
            }
        }
    }
    
    $('nav-status').textContent = 'Recalculating to avoid road...';
    
    // Use current location as new start
    const currentLoc = navMarker.getLatLng();
    const snapStart = graph.findClosestNode(currentLoc.lat, currentLoc.lng).nodeId;
    
    // Target is still the final destination
    // For multi-stop, ideally we route to the next stop, but for simplicity we route to the final end
    const snapEnd = graph.findClosestNode(endLatLng.lat, endLatLng.lng).nodeId;
    
    if (!snapStart || !snapEnd) {
        $('nav-status').textContent = 'Error: Cannot find road network nearby.';
        return;
    }
    
    // Recalculate silently
    let gen = pathfinder.astar(snapStart, snapEnd);
    let lastStep = null;
    let res = gen.next();
    while(!res.done) {
        lastStep = res.value;
        res = gen.next();
    }
    
    if (lastStep && lastStep.type === 'path') {
        // Update nav path
        navPathCoords = lastStep.path;
        navTotalDist = lastStep.distance;
        navClosestIdx = 0;
        
        // Redraw on map
        animator.clear();
        animator._addPathPolyline(navPathCoords);
        $('nav-status').textContent = 'Route updated!';
        
        // Generate new audio instructions
        if (navEngine) navEngine.generateInstructions(navPathCoords, graph);
    } else {
        $('nav-status').textContent = 'No alternate route found!';
    }
};

function startNavigation() {
    if (!lastFoundPath || lastFoundPath.length < 2) {
        setStatus('error', 'No path available. Find a path first.');
        return;
    }
    if (!navigator.geolocation) {
        setStatus('error', 'Geolocation not supported on this device');
        return;
    }

    // Stop any existing live tracking
    if (isTracking) stopLiveTracking();

    isNavigating = true;
    navPathCoords = lastFoundPath;
    navTotalDist = lastFoundDistance;
    navClosestIdx = 0;
    navStartTime = Date.now();
    navSpeedSamples = [];
    isAutoFollowing = true;

    const controlPanel = $('control-panel');
    if (controlPanel) controlPanel.style.display = 'none';

    const recenterBtn = $('nav-recenter-btn');
    if (recenterBtn) recenterBtn.style.display = 'none';

    // Enter navigation UI mode
    document.body.classList.add('navigating');
    $('nav-hud').classList.add('visible');
    $('nav-remaining').textContent = formatDist(navTotalDist);
    $('nav-covered').textContent = '0 m';
    $('nav-progress-fill').style.width = '0%';
    $('nav-status').textContent = 'Acquiring GPS...';

    // Zoom in for navigation
    map.setZoom(17);

    // Safari audio unlock (MUST be inside this click handler)
    if (navEngine) navEngine.initializeAudio();

    // Start high-accuracy GPS watch
    navWatchId = navigator.geolocation.watchPosition(
        onNavPositionUpdate,
        (err) => {
            console.error('Nav GPS error:', err);
            $('nav-status').textContent = 'GPS signal lost — trying to reconnect...';
        },
        { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
    );
}

function onNavPositionUpdate(pos) {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const accuracy = pos.coords.accuracy;
    const speed = pos.coords.speed; // m/s, can be null

    // Calculate bearing if we have a previous position
    let bearing = navMarker && navMarker.options.bearing ? navMarker.options.bearing : 0;
    if (pos.coords.heading !== null && !isNaN(pos.coords.heading)) {
        // Use device's built-in compass/GPS heading if available
        bearing = pos.coords.heading;
        if (navMarker) navMarker.options.bearing = bearing;
    } else if (navMarker && navMarker.getLatLng()) {
        const prev = navMarker.getLatLng();
        // Only update bearing if we moved significantly (> 4 meters) to prevent jitter
        if (RoadGraph.haversine(prev.lat, prev.lng, lat, lng) > 4) {
            const toRad = (deg) => (deg * Math.PI) / 180;
            const toDeg = (rad) => (rad * 180) / Math.PI;
            const dLon = toRad(lng - prev.lng);
            const y = Math.sin(dLon) * Math.cos(toRad(lat));
            const x = Math.cos(toRad(prev.lat)) * Math.sin(toRad(lat)) - Math.sin(toRad(prev.lat)) * Math.cos(toRad(lat)) * Math.cos(dLon);
            bearing = (toDeg(Math.atan2(y, x)) + 360) % 360;
            navMarker.options.bearing = bearing;
        }
    }

    // Update / create the navigation marker
    if (!navMarker) {
        navAccuracyCircle = L.circle([lat, lng], {
            radius: Math.min(accuracy, 100),
            color: 'rgba(59, 130, 246, 0.25)',
            fillColor: 'rgba(59, 130, 246, 0.1)',
            fillOpacity: 1, weight: 1, interactive: false,
        }).addTo(map);

        const arrowIcon = L.divIcon({
            className: 'nav-arrow-icon',
            html: `<div style="width: 24px; height: 24px; background: #3b82f6; clip-path: polygon(50% 0%, 0% 100%, 50% 80%, 100% 100%); transform: rotate(${bearing}deg); box-shadow: 0 4px 6px rgba(0,0,0,0.3);"></div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        });

        navMarker = L.marker([lat, lng], {
            icon: arrowIcon, interactive: false, bearing: bearing
        }).addTo(map);
    } else {
        navMarker.setLatLng([lat, lng]);
        navAccuracyCircle.setLatLng([lat, lng]);
        navAccuracyCircle.setRadius(Math.min(accuracy, 100));
        
        // Update rotation
        const iconDiv = navMarker.getElement();
        if (iconDiv && iconDiv.firstElementChild) {
            iconDiv.firstElementChild.style.transform = `rotate(${bearing}deg)`;
            iconDiv.firstElementChild.style.transition = 'transform 0.5s ease-out';
        }
    }

    // Center map on user if auto-following
    if (isAutoFollowing) {
        const point = map.project([lat, lng], map.getZoom());
        point.y -= map.getSize().y / 6; 
        const offsetLatLng = map.unproject(point, map.getZoom());
        map.panTo(offsetLatLng, { animate: true, duration: 0.5 });
    }

    // Find closest point on path
    let minDist = Infinity;
    let closestIdx = navClosestIdx;
    const searchStart = Math.max(0, navClosestIdx - 3);
    for (let i = searchStart; i < navPathCoords.length; i++) {
        const p = navPathCoords[i];
        const d = RoadGraph.haversine(lat, lng, p.lat, p.lon);
        if (d < minDist) {
            minDist = d;
            closestIdx = i;
        }
        // Increase lookahead to 150 points to prevent false-positives at high biking speeds
        if (i > closestIdx + 150 && minDist < 200) break;
    }
    navClosestIdx = closestIdx;

    // Calculate distances
    const coveredDist = calcPathDistance(navPathCoords, 0, navClosestIdx);
    const remainingDist = navTotalDist - coveredDist;
    const progress = Math.min((coveredDist / navTotalDist) * 100, 100);

    // Speed & ETA
    if (speed != null && speed > 0.3) {
        navSpeedSamples.push(speed);
        if (navSpeedSamples.length > 10) navSpeedSamples.shift();
    }
    const avgSpeed = navSpeedSamples.length > 0
        ? navSpeedSamples.reduce((a, b) => a + b, 0) / navSpeedSamples.length
        : 0;
    const etaSeconds = avgSpeed > 0.5 ? remainingDist / avgSpeed : 0;

    // Check for audio instructions
    if (navEngine && navClosestIdx < navPathCoords.length - 1) {
        const d = RoadGraph.haversine(lat, lng, navPathCoords[navClosestIdx + 1].lat, navPathCoords[navClosestIdx + 1].lon || navPathCoords[navClosestIdx + 1].lng);
        navEngine.checkPosition(navClosestIdx, d);
    }

    // Update HUD
    $('nav-remaining').textContent = formatDist(Math.max(0, remainingDist));
    $('nav-covered').textContent = formatDist(coveredDist);
    $('nav-progress-fill').style.width = progress.toFixed(1) + '%';

    if (etaSeconds > 0) {
        $('nav-eta').textContent = formatTime(etaSeconds);
    } else {
        $('nav-eta').textContent = '—';
    }

    // Status message & Manual Reroute
    if (minDist > 75) {
        $('nav-status').textContent = '⚠ Off route. Tap Reroute if needed.';
        $('nav-status').style.color = '#ef4444';
        $('nav-reroute-btn').style.display = 'block';
    } else if (remainingDist < 30) {
        $('nav-status').textContent = '🎉 You have arrived at your destination!';
        $('nav-status').style.color = 'inherit';
        $('nav-reroute-btn').style.display = 'none';
    } else {
        const speedKmh = avgSpeed * 3.6;
        $('nav-status').textContent = 'Navigating' + (speedKmh > 1 ? ' · ' + speedKmh.toFixed(0) + ' km/h' : '') + ' · GPS ±' + Math.round(accuracy) + 'm';
        $('nav-status').style.color = 'inherit';
        $('nav-reroute-btn').style.display = 'none';
    }
}

function endNavigation() {
    isNavigating = false;
    document.body.classList.remove('navigating');
    $('nav-hud').classList.remove('visible');

    if (navWatchId !== null) {
        navigator.geolocation.clearWatch(navWatchId);
        navWatchId = null;
    }
    if (navMarker) { map.removeLayer(navMarker); navMarker = null; }
    if (navAccuracyCircle) { map.removeLayer(navAccuracyCircle); navAccuracyCircle = null; }

    navPathCoords = [];
    navClosestIdx = 0;
    navSpeedSamples = [];

    map.setZoom(14);
}

// Calculate actual path distance between two indices
function calcPathDistance(coords, fromIdx, toIdx) {
    let dist = 0;
    for (let i = fromIdx + 1; i <= toIdx && i < coords.length; i++) {
        dist += RoadGraph.haversine(
            coords[i - 1].lat, coords[i - 1].lon,
            coords[i].lat, coords[i].lon
        );
    }
    return dist;
}

function formatDist(meters) {
    if (meters >= 1000) return (meters / 1000).toFixed(1) + ' km';
    return Math.round(meters) + ' m';
}

function formatTime(seconds) {
    if (seconds < 60) return Math.round(seconds) + 's';
    if (seconds < 3600) return Math.round(seconds / 60) + ' min';
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    return h + 'h ' + m + 'm';
}

