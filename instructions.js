/**
 * Turn-By-Turn Instruction Generator and Audio Engine
 */
class NavigationEngine {
    constructor() {
        this.synth = window.speechSynthesis;
        this.instructions = []; // Array of { coordIndex, distanceToTurn, text, type }
        this.currentInstructionIndex = 0;
        
        // Preferences
        this.prefs = {
            audioDetail: localStorage.getItem('audioDetail') || 'detailed' // 'detailed', 'brief', 'off'
        };
    }

    setPreference(key, value) {
        this.prefs[key] = value;
        localStorage.setItem(key, value);
    }

    // Required for Safari to unlock the Speech Synthesis engine
    initializeAudio() {
        if (this.prefs.audioDetail === 'off') return;
        const utterance = new SpeechSynthesisUtterance('Navigation started.');
        utterance.volume = 0; // Play silently or quietly to unlock
        this.synth.speak(utterance);
    }

    generateInstructions(pathCoords, graph) {
        this.instructions = [];
        this.currentInstructionIndex = 0;
        this.pathCoords = pathCoords; // Store for distance calculations
        
        if (pathCoords.length < 3) return;

        let accumulatedDistance = 0;
        let lastManeuverIndex = 0;

        for (let i = 1; i < pathCoords.length - 1; i++) {
            const prev = pathCoords[i - 1];
            const curr = pathCoords[i];
            const next = pathCoords[i + 1];

            const dist = RoadGraph.haversine(prev.lat, prev.lon, curr.lat, curr.lon);
            accumulatedDistance += dist;

            const bearing1 = this._getBearing(prev, curr);
            const bearing2 = this._getBearing(curr, next);
            
            let diff = bearing2 - bearing1;
            if (diff > 180) diff -= 360;
            if (diff < -180) diff += 360;

            let turnType = null;
            let turnText = null;

            // Check if this node is an intersection (has > 2 edges)
            let isIntersection = false;
            if (graph && curr.id) {
                const edges = graph.adjacency.get(curr.id) || [];
                // An intersection has > 2 outgoing edges (or if 2-way roads, >2 total connections)
                if (edges.length > 1) { // since we only look at outgoing, if there's >1 option from here, it's a fork
                    isIntersection = true;
                }
            }

            if (diff > 25 && diff <= 70) { turnType = 'slight_right'; turnText = 'slight right'; }
            else if (diff > 70 && diff <= 110) { turnType = 'right'; turnText = 'right'; }
            else if (diff > 110 && diff <= 160) { turnType = 'sharp_right'; turnText = 'sharp right'; }
            else if (diff < -25 && diff >= -70) { turnType = 'slight_left'; turnText = 'slight left'; }
            else if (diff < -70 && diff >= -110) { turnType = 'left'; turnText = 'left'; }
            else if (diff < -110 && diff >= -160) { turnType = 'sharp_left'; turnText = 'sharp left'; }
            // Forks / Flyovers (angles between 10 and 25)
            else if (isIntersection && diff > 10 && diff <= 25) { turnType = 'keep_right'; turnText = 'keep right (e.g. for flyover or fork)'; }
            else if (isIntersection && diff < -10 && diff >= -25) { turnType = 'keep_left'; turnText = 'keep left (e.g. for flyover or fork)'; }
            // Straight through intersection
            else if (isIntersection && Math.abs(diff) <= 10) { turnType = 'straight'; turnText = 'straight ahead'; }

            if (turnType && turnType !== 'straight') {
                this.instructions.push({
                    pathIndex: i,
                    distanceFromLast: accumulatedDistance,
                    type: turnType,
                    text: turnText,
                    spoken_early: false,
                    spoken_imminent: false
                });
                accumulatedDistance = 0;
                lastManeuverIndex = i;
            }
        }
        
        let distToEnd = 0;
        for(let j = lastManeuverIndex; j < pathCoords.length - 1; j++){
            distToEnd += RoadGraph.haversine(pathCoords[j].lat, pathCoords[j].lon || pathCoords[j].lng, pathCoords[j+1].lat, pathCoords[j+1].lon || pathCoords[j+1].lng);
        }
        this.instructions.push({
            pathIndex: pathCoords.length - 1,
            distanceFromLast: distToEnd,
            type: 'destination',
            text: 'destination',
            spoken_early: false,
            spoken_imminent: false
        });
    }

    _getBearing(start, end) {
        const toRad = (deg) => (deg * Math.PI) / 180;
        const toDeg = (rad) => (rad * 180) / Math.PI;
        const lat1 = toRad(start.lat), lat2 = toRad(end.lat);
        const lon1 = toRad(start.lon), lon2 = toRad(end.lon);
        const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
        const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
        return (toDeg(Math.atan2(y, x)) + 360) % 360;
    }

    checkPosition(currentIdx, distanceToNextNode) {
        if (this.prefs.audioDetail === 'off') return;
        if (this.currentInstructionIndex >= this.instructions.length) return;

        const nextInst = this.instructions[this.currentInstructionIndex];
        
        if (currentIdx >= nextInst.pathIndex) {
            this.currentInstructionIndex++;
            return;
        }

        // Calculate precise distance to the turn
        let distToTurn = distanceToNextNode;
        for (let i = currentIdx + 1; i < nextInst.pathIndex; i++) {
            const p1 = this.pathCoords[i];
            const p2 = this.pathCoords[i+1];
            distToTurn += RoadGraph.haversine(p1.lat, p1.lon, p2.lat, p2.lon);
        }

        // Dynamic multi-stage alerts
        if (distToTurn <= 150 && !nextInst.spoken_early) {
            this.speak(nextInst, 'early', distToTurn);
            nextInst.spoken_early = true;
        }
        
        if (distToTurn <= 25 && !nextInst.spoken_imminent) {
            this.speak(nextInst, 'imminent');
            nextInst.spoken_imminent = true;
        }
    }

    speak(instruction, stage, dist = 0) {
        if (this.prefs.audioDetail === 'off') return;
        if (this.prefs.audioDetail === 'brief' && stage === 'early') return; // Skip early alerts for brief mode
        
        let phrase = '';
        if (instruction.type === 'destination') {
            phrase = stage === 'early' 
                ? `In ${Math.round(dist/10)*10} meters, you will reach your destination.`
                : 'You have arrived at your destination.';
        } else if (instruction.type === 'reroute') {
            phrase = instruction.text;
        } else {
            // Clean up text
            let readableText = instruction.text.replace(' (e.g. for flyover or fork)', '');
            
            if (stage === 'early') {
                if (instruction.type.includes('keep')) {
                    phrase = `In ${Math.round(dist/10)*10} meters, keep ${instruction.type === 'keep_right' ? 'right' : 'left'}.`;
                } else {
                    phrase = `In ${Math.round(dist/10)*10} meters, turn ${readableText}.`;
                }
            } else {
                if (instruction.type.includes('keep')) {
                    phrase = `Keep ${instruction.type === 'keep_right' ? 'right' : 'left'}.`;
                } else {
                    phrase = `Turn ${readableText}.`;
                }
            }
        }

        const utterance = new SpeechSynthesisUtterance(phrase);
        utterance.rate = 1.0; // Normal speaking rate
        utterance.pitch = 1.0;
        
        // Cancel only if we are speaking an older instruction
        if (stage === 'imminent') this.synth.cancel(); 
        
        this.synth.speak(utterance);
    }
}
