window.CampusMap = (function () {
  const CATEGORY_META = {
    food: { icon: '🍔', label: 'Food & Snacks' },
    drinks: { icon: '🧋', label: 'Drinks & Coffee' },
    printing: { icon: '🖨️', label: 'Printing & Docs' },
    supplies: { icon: '✏️', label: 'School Supplies' },
    merch: { icon: '👕', label: 'Apparel & Merch' },
    services: { icon: '🛠️', label: 'Student Services' }
  };

  function getCategoryMeta(cat) {
    return CATEGORY_META[cat] || { icon: '🏪', label: 'Campus Vendor' };
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Convert 0-100 map_x / map_y percentages to WMSU Baliwasan GPS coordinates
  function mapPercentToLatLng(mapX, mapY) {
    // Campus bounds around 6.9133, 122.0612
    const minLat = 6.9122;
    const maxLat = 6.9148;
    const minLng = 122.0598;
    const maxLng = 122.0626;
    const lat = maxLat - (mapY / 100) * (maxLat - minLat);
    const lng = minLng + (mapX / 100) * (maxLng - minLng);
    return {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6))
    };
  }

  function buildCampusSvg() {
    return `
      <svg class="bp-svg" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(139,18,40,0.05)" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="1000" height="600" fill="url(#grid)"/>

        <!-- Normal Road along bottom -->
        <rect x="0" y="535" width="1000" height="52" fill="#d7d2cc"/>
        <line x1="0" y1="561" x2="1000" y2="561" stroke="#ffffff" stroke-width="3" stroke-dasharray="16 14"/>
        <text x="500" y="566" text-anchor="middle" fill="#4b4541" font-size="15" font-weight="700" font-family="system-ui">NORMAL ROAD — BALIWASAN, ZAMBOANGA CITY</text>

        <!-- Campus Internal Walkways -->
        <path d="M 500 535 L 500 100" stroke="#e5dfd5" stroke-width="26" fill="none"/>
        <path d="M 180 420 L 820 420" stroke="#e5dfd5" stroke-width="20" fill="none"/>
        <path d="M 180 260 L 820 260" stroke="#e5dfd5" stroke-width="18" fill="none"/>
        <path d="M 240 430 L 240 180" stroke="#e5dfd5" stroke-width="16" fill="none"/>
        <path d="M 740 430 L 740 160" stroke="#e5dfd5" stroke-width="16" fill="none"/>

        <!-- Campus Green Quadrangles -->
        <rect x="360" y="330" width="240" height="75" rx="18" fill="#cde3c5" stroke="#a6c89a" stroke-width="2"/>
        <rect x="355" y="165" width="170" height="75" rx="14" fill="#cde3c5" stroke="#a6c89a" stroke-width="2"/>

        <!-- Campus Buildings -->
        <!-- Main Gate -->
        <rect x="445" y="498" width="110" height="32" rx="8" fill="#8b1228" stroke="#f3c64f" stroke-width="2.5"/>
        <!-- Admin Building -->
        <rect x="420" y="395" width="160" height="58" rx="10" fill="#fff" stroke="#8b1228" stroke-width="2.5"/>
        <!-- CTE -->
        <rect x="145" y="395" width="175" height="62" rx="10" fill="#fff" stroke="#8b1228" stroke-width="2"/>
        <!-- Student Center & Canteen -->
        <rect x="645" y="350" width="175" height="70" rx="12" fill="#fff8e2" stroke="#d4a017" stroke-width="2.5"/>
        <!-- University Library -->
        <rect x="395" y="255" width="155" height="64" rx="10" fill="#fff" stroke="#8b1228" stroke-width="2"/>
        <!-- Juanito A. Bruno Gym -->
        <rect x="650" y="215" width="190" height="90" rx="14" fill="#fbecef" stroke="#8b1228" stroke-width="2.5"/>
        <!-- COE / CSM -->
        <rect x="245" y="125" width="190" height="72" rx="10" fill="#fff" stroke="#8b1228" stroke-width="2"/>
        <!-- CLA -->
        <rect x="100" y="215" width="155" height="68" rx="10" fill="#fff" stroke="#8b1228" stroke-width="2"/>
        <!-- Baliwasan Back Gate -->
        <rect x="560" y="72" width="135" height="34" rx="8" fill="#63091a" stroke="#f3c64f" stroke-width="2"/>

        <!-- WMSU Campus Title Watermark -->
        <text x="24" y="34" fill="#8b1228" font-size="16" font-weight="800" font-family="system-ui" opacity="0.85">WMSU BALIWASAN MAIN CAMPUS</text>
      </svg>
    `;
  }

  function createStudentMap(options) {
    const {
      blueprintEl,
      leafletEl,
      onSelectVendor
    } = options;

    let currentMode = 'blueprint';
    let vendors = [];
    let zones = [];
    let selectedVendorId = null;
    let newlyAddedIds = new Set();
    let leafletMap = null;
    let leafletMarkersLayer = null;

    function initLeafletIfAvailable() {
      if (leafletMap || typeof window.L === 'undefined') return Boolean(leafletMap);
      try {
        leafletMap = window.L.map(leafletEl, {
          center: [6.9134, 122.0611],
          zoom: 18,
          maxZoom: 20,
          minZoom: 16
        });
        window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 20
        }).addTo(leafletMap);
        leafletMarkersLayer = window.L.layerGroup().addTo(leafletMap);
        return true;
      } catch {
        return false;
      }
    }

    function renderBlueprint() {
      const wrapper = document.createElement('div');
      wrapper.className = 'bp-wrapper';
      wrapper.innerHTML = buildCampusSvg();

      for (const z of zones) {
        const lbl = document.createElement('div');
        lbl.className = 'bp-zone-label';
        lbl.style.left = `${z.map_x}%`;
        lbl.style.top = `${z.map_y}%`;
        lbl.textContent = z.name.replace(/\s*\(.*?\)/g, '');
        wrapper.appendChild(lbl);
      }

      for (const v of vendors) {
        const meta = getCategoryMeta(v.category);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'map-pin';
        if (v.id === selectedVendorId) btn.classList.add('selected');
        if (newlyAddedIds.has(v.id)) btn.classList.add('new-flash');
        btn.style.left = `${v.map_x}%`;
        btn.style.top = `${v.map_y}%`;
        btn.title = `${v.stall_name} (${v.products.length} items)`;
        btn.setAttribute('aria-label', `${v.stall_name} at ${v.campus_area}`);
        btn.innerHTML = `
          <div class="pin-bubble"><span class="pin-bubble-inner">${meta.icon}</span></div>
          <div class="pin-tag">${escapeHtml(v.stall_name)}</div>
        `;
        btn.addEventListener('click', () => {
          selectedVendorId = v.id;
          render();
          if (onSelectVendor) onSelectVendor(v);
        });
        wrapper.appendChild(btn);
      }

      blueprintEl.innerHTML = '';
      blueprintEl.appendChild(wrapper);
    }

    function renderLeaflet() {
      if (!initLeafletIfAvailable()) return;
      leafletMarkersLayer.clearLayers();

      for (const v of vendors) {
        const meta = getCategoryMeta(v.category);
        const isSelected = v.id === selectedVendorId;
        const html = `
          <div class="map-pin ${isSelected ? 'selected' : ''}" style="position:relative; transform: translate(-50%, -100%);">
            <div class="pin-bubble"><span class="pin-bubble-inner">${meta.icon}</span></div>
            <div class="pin-tag">${escapeHtml(v.stall_name)}</div>
          </div>
        `;
        const icon = window.L.divIcon({
          className: 'leaflet-pin-wrap',
          html,
          iconSize: [0, 0],
          iconAnchor: [0, 0]
        });
        const marker = window.L.marker([v.lat, v.lng], { icon });
        marker.on('click', () => {
          selectedVendorId = v.id;
          render();
          if (onSelectVendor) onSelectVendor(v);
        });
        marker.addTo(leafletMarkersLayer);
      }
    }

    function render() {
      renderBlueprint();
      if (currentMode === 'street') {
        renderLeaflet();
      }
    }

    function setMode(mode) {
      if (mode === 'street' && typeof window.L === 'undefined') {
        return false;
      }
      currentMode = mode;
      if (mode === 'street') {
        blueprintEl.classList.add('hidden');
        leafletEl.classList.remove('hidden');
        initLeafletIfAvailable();
        renderLeaflet();
        setTimeout(() => leafletMap && leafletMap.invalidateSize(), 60);
      } else {
        leafletEl.classList.add('hidden');
        blueprintEl.classList.remove('hidden');
        renderBlueprint();
      }
      return true;
    }

    function setData(nextVendors, nextZones, highlightIds = []) {
      vendors = nextVendors || [];
      if (nextZones && nextZones.length) zones = nextZones;
      newlyAddedIds = new Set(highlightIds);
      render();
      if (highlightIds.length) {
        setTimeout(() => {
          newlyAddedIds.clear();
        }, 3000);
      }
    }

    function selectVendor(vendorId) {
      selectedVendorId = vendorId;
      render();
      const found = vendors.find((v) => v.id === vendorId);
      if (found && currentMode === 'street' && leafletMap) {
        leafletMap.panTo([found.lat, found.lng]);
      }
    }

    return {
      setData,
      setMode,
      selectVendor
    };
  }

  function createPinPicker(containerEl, initialCoords, onChange) {
    let coords = {
      map_x: initialCoords?.map_x ?? 50,
      map_y: initialCoords?.map_y ?? 70,
      lat: initialCoords?.lat ?? 6.9130,
      lng: initialCoords?.lng ?? 122.0611
    };
    let zones = [];

    function render() {
      const wrapper = document.createElement('div');
      wrapper.className = 'bp-wrapper';
      wrapper.innerHTML = buildCampusSvg();

      for (const z of zones) {
        const lbl = document.createElement('div');
        lbl.className = 'bp-zone-label';
        lbl.style.left = `${z.map_x}%`;
        lbl.style.top = `${z.map_y}%`;
        lbl.textContent = z.name.replace(/\s*\(.*?\)/g, '');
        wrapper.appendChild(lbl);
      }

      const pin = document.createElement('div');
      pin.className = 'map-pin selected';
      pin.style.left = `${coords.map_x}%`;
      pin.style.top = `${coords.map_y}%`;
      pin.style.pointerEvents = 'none';
      pin.innerHTML = `
        <div class="pin-bubble"><span class="pin-bubble-inner">📍</span></div>
        <div class="pin-tag">Your Stall Pin</div>
      `;
      wrapper.appendChild(pin);

      wrapper.addEventListener('click', (e) => {
        const rect = wrapper.getBoundingClientRect();
        const xPct = Math.min(95, Math.max(5, ((e.clientX - rect.left) / rect.width) * 100));
        const yPct = Math.min(93, Math.max(7, ((e.clientY - rect.top) / rect.height) * 100));
        const gps = mapPercentToLatLng(xPct, yPct);
        coords = {
          map_x: Number(xPct.toFixed(2)),
          map_y: Number(yPct.toFixed(2)),
          lat: gps.lat,
          lng: gps.lng
        };
        render();
        if (onChange) onChange(coords);
      });

      containerEl.innerHTML = '';
      containerEl.appendChild(wrapper);
    }

    function setZones(nextZones) {
      zones = nextZones || [];
      render();
    }

    function setCoords(nextCoords) {
      coords = {
        map_x: nextCoords.map_x,
        map_y: nextCoords.map_y,
        lat: nextCoords.lat,
        lng: nextCoords.lng
      };
      render();
    }

    function getCoords() {
      return { ...coords };
    }

    render();
    return { setZones, setCoords, getCoords };
  }

  return {
    getCategoryMeta,
    escapeHtml,
    createStudentMap,
    createPinPicker
  };
})();
