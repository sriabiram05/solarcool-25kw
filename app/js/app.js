/**
 * SOLARCOOL 25kW — Smart Inverter Exhaust Controller UI
 * Dark & Light Theme | Semicircular Tick Thermostat Dial |
 * Live Top-Right Intake -> Left Dual 9cm Exhaust Suction Animator |
 * Live 30-Pin ESP32 REST Sync + Offline DS3231 Schedule + Telegram Alerts
 */

document.addEventListener('DOMContentLoaded', () => {
  // Erase any old plaintext credentials from earlier test versions
  localStorage.removeItem('solarcool_fb_pass');
  localStorage.removeItem('solarcool_fb_email');
  localStorage.removeItem('solarcool_fb_url');
  localStorage.removeItem('solarcool_fb_key');

  // Pre-configured Firebase project endpoints (public identifiers; secured by Auth + UID Rules)
  const FB_DB_URL = 'https://solarcool-25kw-e3071-default-rtdb.asia-southeast1.firebasedatabase.app';
  const FB_API_KEY = 'AIzaSyCQSGe7BgTo0KXKwhYXfd_qivZ38j0lC_E';

  // 1. App State
  const state = {
    theme: localStorage.getItem('solarcool_theme') || 'dark',
    mode: 'auto', // 'eco', 'auto', 'schedule', 'turbo', 'custom'
    temp: 46.0,
    fanPercent: 65,
    fanRpm: 2555,

    // Auto Threshold Settings
    threshStart: parseFloat(localStorage.getItem('nitrocool_thresh_start') || '40'),
    threshMax: parseFloat(localStorage.getItem('nitrocool_thresh_max') || '58'),
    alertTemp: parseFloat(localStorage.getItem('nitrocool_alert_temp') || '62'),

    // Daily Solar Schedule Settings
    schedEnabled: localStorage.getItem('nitrocool_sched_enabled') !== 'false',
    schedStartTime: localStorage.getItem('nitrocool_sched_start') || '09:00',
    schedEndTime: localStorage.getItem('nitrocool_sched_end') || '17:00',
    schedDayAction: localStorage.getItem('nitrocool_sched_day_action') || 'auto',
    schedNightAction: localStorage.getItem('nitrocool_sched_night_action') || 'off',

    // Connection & Secure Firebase Refresh-Token Session (Defaults to SolarCool Cloud)
    connMode: (localStorage.getItem('nitrocool_conn_mode') === 'esp') ? 'esp' : 'firebase',
    espIp: localStorage.getItem('nitrocool_esp_ip') || '192.168.8.105',
    fbRefreshToken: localStorage.getItem('solarcool_fb_refresh') || '',
    fbIdToken: '',
    fbTokenAt: 0,
    lastAlertIdSeen: 0,
    localHighAlertFired: false,
    chartHistory: []
  };

  // =========================================================================
  // 2. DARK / LIGHT THEME TOGGLE
  // =========================================================================
  const btnThemeToggle = document.getElementById('btn-theme-toggle');
  const metaThemeColor = document.getElementById('meta-theme-color');

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('solarcool_theme', theme);
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', theme === 'light' ? '#f2f3f6' : '#0d0c0b');
    }
    buildDialTicks();
    renderSimpleChart();
    if (typeof renderHistoryChart === 'function') renderHistoryChart();
  }

  if (btnThemeToggle) {
    btnThemeToggle.addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });
  }

  // =========================================================================
  // 3. NAVIGATION TABS (Desktop & Mobile Dock Sync)
  // =========================================================================
  const navTabs = document.querySelectorAll('.nav-tab');
  const mobileNavBtns = document.querySelectorAll('.mobile-nav-btn');
  const tabContents = document.querySelectorAll('.tab-content');

  function switchTab(tabId) {
    tabContents.forEach(el => el.classList.remove('active'));
    navTabs.forEach(el => el.classList.remove('active'));
    mobileNavBtns.forEach(el => el.classList.remove('active'));

    const target = document.getElementById(`view-${tabId}`);
    if (target) target.classList.add('active');

    const activeNav = document.getElementById(`tab-btn-${tabId}`);
    if (activeNav) activeNav.classList.add('active');

    const activeMob = document.querySelector(`.mobile-nav-btn[data-tab="${tabId}"]`);
    if (activeMob) activeMob.classList.add('active');

    if (tabId === 'fans') renderSimpleChart();
  }

  navTabs.forEach(tab => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
  mobileNavBtns.forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

  const btnQuickToSchedule = document.getElementById('btn-quick-to-schedule');
  if (btnQuickToSchedule) {
    btnQuickToSchedule.addEventListener('click', () => switchTab('schedule'));
  }

  // =========================================================================
  // 4. MODE PILLS & COOLING MODES
  // =========================================================================
  const tileEco = document.getElementById('mode-tile-eco');
  const tileAuto = document.getElementById('mode-tile-auto');
  const tileSchedule = document.getElementById('mode-tile-schedule');
  const tileTurbo = document.getElementById('mode-tile-turbo');
  const currentModeTitle = document.getElementById('current-mode-title');
  const btnTurboQuick = document.getElementById('btn-turbo-quick');

  const modeTitleMap = {
    eco: 'Quiet / Eco Exhaust',
    auto: 'Auto Smart Cooling',
    schedule: 'Daily Solar Schedule',
    turbo: 'Turbo 100% Exhaust',
    custom: 'Custom Manual Speed'
  };

  function updateModeButtonsUI(mode) {
    [tileEco, tileAuto, tileSchedule, tileTurbo].forEach(el => el && el.classList.remove('active'));
    if (btnTurboQuick) btnTurboQuick.classList.remove('active');

    if (mode === 'eco' && tileEco) tileEco.classList.add('active');
    else if (mode === 'auto' && tileAuto) tileAuto.classList.add('active');
    else if (mode === 'schedule' && tileSchedule) tileSchedule.classList.add('active');
    else if (mode === 'turbo') {
      if (tileTurbo) tileTurbo.classList.add('active');
      if (btnTurboQuick) btnTurboQuick.classList.add('active');
    }

    if (currentModeTitle) {
      currentModeTitle.textContent = modeTitleMap[mode] || 'Auto Smart Cooling';
    }
  }

  function setCoolingMode(newMode) {
    state.mode = newMode;
    lastUserCommandAt = Date.now();
    pendingMode = newMode;
    updateModeButtonsUI(newMode);

    if (newMode === 'eco') {
      state.fanPercent = 25;
      showToast('Quiet mode: Exhaust array set to 25%');
      sendToEsp32({ mode: 'eco' });
    } else if (newMode === 'auto') {
      calculateAutoFanSpeed();
      showToast('Auto mode: Smart inverter temperature curve active');
      sendToEsp32({ mode: 'auto' });
    } else if (newMode === 'schedule') {
      calculateAutoFanSpeed();
      showToast('Schedule mode: Following daily DS3231 solar window');
      sendToEsp32({ mode: 'schedule' });
    } else if (newMode === 'turbo') {
      state.fanPercent = 100;
      showToast('Turbo active: Exhaust array running at 100%');
      sendToEsp32({ mode: 'turbo', boost: true });
    }

    updateUI();
  }

  if (tileEco) tileEco.addEventListener('click', () => setCoolingMode('eco'));
  if (tileAuto) tileAuto.addEventListener('click', () => setCoolingMode('auto'));
  if (tileSchedule) tileSchedule.addEventListener('click', () => setCoolingMode('schedule'));
  if (tileTurbo) tileTurbo.addEventListener('click', () => setCoolingMode('turbo'));
  if (btnTurboQuick) {
    btnTurboQuick.addEventListener('click', () => {
      setCoolingMode(state.mode === 'turbo' ? 'auto' : 'turbo');
    });
  }

  // =========================================================================
  // 5. AUTO FAN CURVE & SCHEDULE MATH
  // =========================================================================
  function calculateAutoFanSpeed() {
    if (state.mode !== 'auto' && state.mode !== 'schedule') return;

    if (state.mode === 'schedule' && state.schedEnabled) {
      if (!isCurrentlyDaytime()) {
        if (state.temp >= state.alertTemp) {
          state.fanPercent = 100;
          return;
        }
        state.fanPercent = state.schedNightAction === 'eco' ? 25 : 0;
        return;
      } else if (state.schedDayAction === 'turbo') {
        state.fanPercent = 100;
        return;
      }
    }

    const t = state.temp;
    const startT = state.threshStart;
    const maxT = state.threshMax;

    if (t < startT) {
      state.fanPercent = 0;
    } else if (t >= maxT || maxT <= startT) {
      state.fanPercent = 100;
    } else {
      const ratio = (t - startT) / (maxT - startT);
      state.fanPercent = Math.round(35 + ratio * 65);
    }
  }

  // =========================================================================
  // 6. SEMICIRCULAR TICK THERMOSTAT DIAL
  // =========================================================================
  const dialTicksGroup = document.getElementById('dial-ticks-group');
  const dialTempArc = document.getElementById('dial-temp-arc');
  const dialTempKnob = document.getElementById('dial-temp-knob');
  let arcTotalLength = 490;

  function buildDialTicks() {
    if (!dialTicksGroup) return;
    dialTicksGroup.innerHTML = '';
    const cx = 160, cy = 148, rInner = 132, rOuter = 142;
    const startDeg = 150; // bottom-left
    const sweepDeg = 240; // across top to bottom-right (390°)
    const totalTicks = 40;
    const progress = Math.max(0, Math.min(1, (state.temp - 25) / 50));
    const activeTicks = Math.round(progress * totalTicks);

    for (let i = 0; i <= totalTicks; i++) {
      const angle = (startDeg + (i / totalTicks) * sweepDeg) * (Math.PI / 180);
      const isMajor = i % 5 === 0;
      const r1 = isMajor ? rInner - 3 : rInner;
      const r2 = isMajor ? rOuter + 2 : rOuter;
      const x1 = cx + Math.cos(angle) * r1;
      const y1 = cy + Math.sin(angle) * r1;
      const x2 = cx + Math.cos(angle) * r2;
      const y2 = cy + Math.sin(angle) * r2;

      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', x1.toFixed(1));
      line.setAttribute('y1', y1.toFixed(1));
      line.setAttribute('x2', x2.toFixed(1));
      line.setAttribute('y2', y2.toFixed(1));
      line.setAttribute('stroke-width', isMajor ? '2.2' : '1.4');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('stroke', i <= activeTicks ? 'var(--accent)' : 'var(--tick-inactive)');
      dialTicksGroup.appendChild(line);
    }

    if (dialTempArc && dialTempArc.getTotalLength) {
      arcTotalLength = dialTempArc.getTotalLength();
      dialTempArc.style.strokeDasharray = `${arcTotalLength}`;
    }
  }

  // =========================================================================
  // 7. UPDATE ALL UI ELEMENTS
  // =========================================================================
  const homeTempNumber = document.getElementById('home-temp-number');
  const tempStatusBadge = document.getElementById('temp-status-badge');
  const homeFanNumber = document.getElementById('home-fan-number');
  const homeFanRpmText = document.getElementById('home-fan-rpm-text');
  const fansStatusBadge = document.getElementById('fans-status-badge');
  const dialFanArc = document.getElementById('dial-fan-arc');
  const airflowBadge = document.getElementById('airflow-badge');
  const conditionDot = document.getElementById('condition-dot');

  const fan1MiniRpm = document.getElementById('fan1-mini-rpm');
  const fan2MiniRpm = document.getElementById('fan2-mini-rpm');
  const cardFan1Rpm = document.getElementById('card-fan1-rpm');
  const cardFan2Rpm = document.getElementById('card-fan2-rpm');
  const statFanWatts = document.getElementById('stat-fan-watts');
  const statInverterState = document.getElementById('stat-inverter-state');
  const coolingActionMsg = document.getElementById('cooling-action-msg');
  const manualSpeedDisplay = document.getElementById('manual-speed-display');

  function updateUI() {
    const t = state.temp;
    const progress = Math.max(0, Math.min(1, (t - 25) / 50));

    if (homeTempNumber) homeTempNumber.textContent = Math.round(t);
    buildDialTicks();

    if (dialTempArc) {
      dialTempArc.style.strokeDashoffset = (arcTotalLength * (1 - progress)).toFixed(1);
      if (dialTempKnob && dialTempArc.getPointAtLength) {
        const pt = dialTempArc.getPointAtLength(arcTotalLength * progress);
        dialTempKnob.setAttribute('cx', pt.x.toFixed(1));
        dialTempKnob.setAttribute('cy', pt.y.toFixed(1));
      }
    }

    if (t >= state.alertTemp) {
      tempStatusBadge.textContent = 'Critical Hot';
      tempStatusBadge.className = 'status-pill pill-danger';
      statInverterState.textContent = 'High Thermal Spike';
      statInverterState.className = 'metric-val val-danger';
      if (conditionDot) conditionDot.style.background = 'var(--danger)';
      coolingActionMsg.textContent = 'High temperature spike! Exhaust fans at maximum suction.';
    } else if (t >= state.threshStart) {
      tempStatusBadge.textContent = 'Active Cooling';
      tempStatusBadge.className = 'status-pill pill-accent';
      statInverterState.textContent = 'Actively Exhausting';
      statInverterState.className = 'metric-val val-accent';
      if (conditionDot) conditionDot.style.background = 'var(--accent)';
      coolingActionMsg.textContent = 'Active exhaust array extracting thermal load cleanly.';
    } else {
      tempStatusBadge.textContent = 'Cool & Safe';
      tempStatusBadge.className = 'status-pill pill-safe';
      statInverterState.textContent = 'Normal Operation';
      statInverterState.className = 'metric-val val-safe';
      if (conditionDot) conditionDot.style.background = 'var(--safe)';
      coolingActionMsg.textContent = 'Heatsink is cool and below fan wake-up temperature.';
    }

    // Fan Ring & RPM
    const speed = state.fanPercent;
    if (homeFanNumber) homeFanNumber.textContent = speed;
    if (manualSpeedDisplay) manualSpeedDisplay.textContent = `${speed}%`;
    state.fanRpm = speed === 0 ? 0 : Math.round(800 + (speed / 100) * 2700);

    if (dialFanArc) {
      const ringCirc = 2 * Math.PI * 74; // ~465
      dialFanArc.style.strokeDasharray = `${ringCirc.toFixed(1)}`;
      dialFanArc.style.strokeDashoffset = (ringCirc * (1 - speed / 100)).toFixed(1);
    }

    const rpmLabel = `${state.fanRpm.toLocaleString()} RPM`;
    if (homeFanRpmText) homeFanRpmText.textContent = rpmLabel;
    if (fan1MiniRpm) fan1MiniRpm.textContent = rpmLabel;
    if (fan2MiniRpm) fan2MiniRpm.textContent = rpmLabel;
    if (cardFan1Rpm) cardFan1Rpm.textContent = rpmLabel;
    if (cardFan2Rpm) cardFan2Rpm.textContent = rpmLabel;

    // Sync floating 3D Solar House & 3D Inverter stage telemetry
    const heroChipTemp = document.getElementById('hero-chip-temp');
    const heroChipFan = document.getElementById('hero-chip-fan');
    const stageTempTag = document.getElementById('stage-temp-tag');
    const airflowStage = document.getElementById('airflow-3d-stage');
    if (heroChipTemp) heroChipTemp.textContent = `${Math.round(t)}°C`;
    if (heroChipFan) heroChipFan.textContent = `${speed}% • ${rpmLabel}`;
    if (stageTempTag) stageTempTag.textContent = `${t.toFixed(1)}°C`;
    if (airflowStage) {
      airflowStage.classList.toggle('idle', speed === 0);
      const flowSec = Math.max(0.55, 2.2 - (speed / 100) * 1.6);
      airflowStage.style.setProperty('--airflow-speed', `${flowSec.toFixed(2)}s`);
    }

    // Dual 9cm fans power estimate (~0.35A each @ 12V = ~8.4W max)
    const watts = ((speed / 100) * 8.4).toFixed(1);
    if (statFanWatts) statFanWatts.textContent = `${watts} W`;

    // Spin speed CSS variable & U/D turbine card animations
    const spinEls = document.querySelectorAll('.mini-spinner, .fan-disc, .brand-blades');
    const fanCardU = document.getElementById('fan-card-u');
    const fanCardD = document.getElementById('fan-card-d');
    const fan1Tag = document.getElementById('fan1-live-tag');
    const fan2Tag = document.getElementById('fan2-live-tag');
    const fan1Vel = document.getElementById('fan1-vel-fill');
    const fan2Vel = document.getElementById('fan2-vel-fill');

    if (fan1Vel) fan1Vel.style.width = `${speed}%`;
    if (fan2Vel) fan2Vel.style.width = `${speed}%`;

    if (speed === 0) {
      fansStatusBadge.textContent = 'Idle';
      fansStatusBadge.className = 'status-pill pill-cool';
      if (airflowBadge) {
        airflowBadge.textContent = 'NATURAL DRAFT';
        airflowBadge.className = 'status-pill pill-cool';
      }
      if (fanCardU) fanCardU.classList.add('idle');
      if (fanCardD) fanCardD.classList.add('idle');
      if (fan1Tag) fan1Tag.textContent = 'IDLE';
      if (fan2Tag) fan2Tag.textContent = 'IDLE';
      spinEls.forEach(el => { el.style.animationPlayState = 'paused'; });
    } else {
      fansStatusBadge.textContent = speed >= 95 ? 'Max Suction' : 'Spinning';
      fansStatusBadge.className = 'status-pill pill-accent';
      if (airflowBadge) {
        airflowBadge.textContent = speed >= 95 ? 'MAX SUCTION' : 'PULLING HOT AIR';
        airflowBadge.className = 'status-pill pill-accent';
      }
      if (fanCardU) fanCardU.classList.remove('idle');
      if (fanCardD) fanCardD.classList.remove('idle');
      const liveText = speed >= 95 ? 'MAX' : `${speed}%`;
      if (fan1Tag) fan1Tag.textContent = liveText;
      if (fan2Tag) fan2Tag.textContent = liveText;
      const spinSec = Math.max(0.18, 1.25 - (speed / 100) * 1.0);
      document.documentElement.style.setProperty('--fan-spin-speed', `${spinSec}s`);
      spinEls.forEach(el => { el.style.animationPlayState = 'running'; });
    }

    updateThermalScaleVisual();

    const qbThresholdText = document.getElementById('qb-threshold-text');
    if (qbThresholdText) {
      qbThresholdText.innerHTML = `Auto Thresholds: Start at <em>${state.threshStart}°C</em> &bull; Max at <em>${state.threshMax}°C</em>`;
    }

    const zSafe = document.getElementById('zone-safe-val');
    const zRamp = document.getElementById('zone-ramp-val');
    const zAlert = document.getElementById('zone-alert-val');
    if (zSafe) zSafe.textContent = `< ${state.threshStart}°C`;
    if (zRamp) zRamp.textContent = `${state.threshStart}–${state.threshMax}°C`;
    if (zAlert) zAlert.textContent = `≥ ${state.alertTemp}°C`;

    recordChartPoint();
  }

  // =========================================================================
  // 8. 3D INVERTER AIRFLOW STREAMLINES (Driven smoothly via CSS SVG animation)
  // =========================================================================

  // =========================================================================
  // 9. MANUAL FAN CONTROL
  // =========================================================================
  const fanSpeedSlider = document.getElementById('fan-speed-slider');
  const presetButtons = document.querySelectorAll('.btn-preset');

  if (fanSpeedSlider) {
    fanSpeedSlider.addEventListener('input', (e) => {
      const val = parseInt(e.target.value);
      state.fanPercent = val;
      state.mode = 'custom';
      lastUserCommandAt = Date.now();
      pendingMode = 'custom';
      updateModeButtonsUI('custom');
      presetButtons.forEach(b => b.classList.remove('active'));
      sendToEsp32({ mode: 'custom', pwm: val });
      updateUI();
    });
  }

  presetButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      presetButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const val = parseInt(btn.dataset.val);
      if (fanSpeedSlider) fanSpeedSlider.value = val;
      state.fanPercent = val;
      state.mode = 'custom';
      lastUserCommandAt = Date.now();
      pendingMode = 'custom';
      updateModeButtonsUI('custom');
      sendToEsp32({ mode: 'custom', pwm: val });
      updateUI();
    });
  });

  // =========================================================================
  // 10. AUTO THRESHOLDS & DYNAMIC THERMAL SCALE BAR
  // =========================================================================
  const threshStartSlider = document.getElementById('thresh-start-slider');
  const threshMaxSlider = document.getElementById('thresh-max-slider');
  const threshAlertSlider = document.getElementById('thresh-alert-slider');
  const threshStartVal = document.getElementById('thresh-start-val');
  const threshMaxVal = document.getElementById('thresh-max-val');
  const threshAlertVal = document.getElementById('thresh-alert-val');
  const barOffLabel = document.getElementById('bar-off-label');
  const barRampLabel = document.getElementById('bar-ramp-label');
  const barTurboLabel = document.getElementById('bar-turbo-label');
  const rangeLivePin = document.getElementById('range-live-pin');
  const rangePinText = document.getElementById('range-pin-text');
  const activeProfileBadge = document.getElementById('active-profile-badge');
  const btnSaveThresholds = document.getElementById('btn-save-thresholds');

  const presetAggressive = document.getElementById('preset-thresh-aggressive');
  const presetBalanced = document.getElementById('preset-thresh-balanced');
  const presetQuiet = document.getElementById('preset-thresh-quiet');

  threshStartSlider.value = state.threshStart;
  threshMaxSlider.value = state.threshMax;
  threshAlertSlider.value = state.alertTemp;
  threshStartVal.textContent = `${state.threshStart}°C`;
  threshMaxVal.textContent = `${state.threshMax}°C`;
  threshAlertVal.textContent = `${state.alertTemp}°C`;

  function updateThermalScaleVisual() {
    if (!barOffLabel) return;
    barOffLabel.textContent = `${state.threshStart}°C`;
    barRampLabel.textContent = `${state.threshStart}°C – ${state.threshMax}°C`;
    barTurboLabel.textContent = `${state.threshMax}°C`;

    const minScale = 10, maxScale = 100, span = maxScale - minScale;
    const offPct = Math.max(2, Math.min(96, ((state.threshStart - minScale) / span) * 100));
    const maxPct = Math.max(offPct, Math.min(98, ((state.threshMax - minScale) / span) * 100));

    const segOff = document.getElementById('seg-off');
    const segRamp = document.getElementById('seg-ramp');
    const segMax = document.getElementById('seg-max');
    if (segOff) segOff.style.width = `${offPct}%`;
    if (segRamp) segRamp.style.width = `${maxPct - offPct}%`;
    if (segMax) segMax.style.width = `${100 - maxPct}%`;

    const pinPercent = Math.max(0, Math.min(100, ((state.temp - minScale) / span) * 100));
    if (rangeLivePin) {
      rangeLivePin.style.left = `${pinPercent}%`;
      rangePinText.textContent = `${Math.round(state.temp)}°C`;
    }
  }

  threshStartSlider.addEventListener('input', (e) => {
    state.threshStart = parseFloat(e.target.value);
    threshStartVal.textContent = `${state.threshStart}°C`;
    if (state.threshStart > state.threshMax) {
      state.threshMax = Math.min(100, state.threshStart);
      threshMaxSlider.value = state.threshMax;
      threshMaxVal.textContent = `${state.threshMax}°C`;
    }
    if (state.mode === 'auto' || state.mode === 'schedule') calculateAutoFanSpeed();
    updateUI();
  });

  threshMaxSlider.addEventListener('input', (e) => {
    state.threshMax = parseFloat(e.target.value);
    threshMaxVal.textContent = `${state.threshMax}°C`;
    if (state.threshMax < state.threshStart) {
      state.threshStart = Math.max(10, state.threshMax);
      threshStartSlider.value = state.threshStart;
      threshStartVal.textContent = `${state.threshStart}°C`;
    }
    if (state.mode === 'auto' || state.mode === 'schedule') calculateAutoFanSpeed();
    updateUI();
  });

  threshAlertSlider.addEventListener('input', (e) => {
    state.alertTemp = parseFloat(e.target.value);
    threshAlertVal.textContent = `${state.alertTemp}°C`;
    const cfgAlert = document.getElementById('cfg-alert-temp');
    const cfgDisp = document.getElementById('cfg-alert-temp-display');
    const statAlert = document.getElementById('stat-alerts-state');
    if (cfgAlert) cfgAlert.value = state.alertTemp;
    if (cfgDisp) cfgDisp.textContent = `${state.alertTemp}°C`;
    if (statAlert) statAlert.textContent = `Armed (${state.alertTemp}°C)`;
  });

  function applyProfile(start, max, alert, name) {
    state.threshStart = start;
    state.threshMax = max;
    state.alertTemp = alert;
    threshStartSlider.value = start;
    threshMaxSlider.value = max;
    threshAlertSlider.value = alert;
    threshStartVal.textContent = `${start}°C`;
    threshMaxVal.textContent = `${max}°C`;
    threshAlertVal.textContent = `${alert}°C`;
    activeProfileBadge.textContent = `${name} Profile`;
    const cfgAlert = document.getElementById('cfg-alert-temp');
    const cfgDisp = document.getElementById('cfg-alert-temp-display');
    const statAlert = document.getElementById('stat-alerts-state');
    if (cfgAlert) cfgAlert.value = alert;
    if (cfgDisp) cfgDisp.textContent = `${alert}°C`;
    if (statAlert) statAlert.textContent = `Armed (${alert}°C)`;
    if (state.mode === 'auto' || state.mode === 'schedule') calculateAutoFanSpeed();
    updateUI();
  }

  presetAggressive.addEventListener('click', () => {
    document.querySelectorAll('.btn-thresh-preset').forEach(b => b.classList.remove('active'));
    presetAggressive.classList.add('active');
    applyProfile(36, 52, 60, 'Aggressive');
    showToast('Aggressive profile selected');
  });
  presetBalanced.addEventListener('click', () => {
    document.querySelectorAll('.btn-thresh-preset').forEach(b => b.classList.remove('active'));
    presetBalanced.classList.add('active');
    applyProfile(40, 58, 62, 'Balanced');
    showToast('Balanced profile selected');
  });
  presetQuiet.addEventListener('click', () => {
    document.querySelectorAll('.btn-thresh-preset').forEach(b => b.classList.remove('active'));
    presetQuiet.classList.add('active');
    applyProfile(45, 65, 68, 'Quiet Eco');
    showToast('Quiet / Eco profile selected');
  });

  btnSaveThresholds.addEventListener('click', () => {
    localStorage.setItem('nitrocool_thresh_start', state.threshStart.toString());
    localStorage.setItem('nitrocool_thresh_max', state.threshMax.toString());
    localStorage.setItem('nitrocool_alert_temp', state.alertTemp.toString());
    sendToEsp32({
      threshStart: state.threshStart,
      threshMax: state.threshMax,
      alertTemp: state.alertTemp
    });
    showToast('Auto thresholds synced to Device');
    if (state.mode === 'auto' || state.mode === 'schedule') calculateAutoFanSpeed();
    updateUI();
  });

  // =========================================================================
  // 11. DAILY SOLAR SCHEDULE (DS3231 RTC)
  // =========================================================================
  const schedMasterEnable = document.getElementById('sched-master-enable');
  const schedEnableLabel = document.getElementById('sched-enable-label');
  const schedStartTime = document.getElementById('sched-start-time');
  const schedEndTime = document.getElementById('sched-end-time');
  const schedDayAction = document.getElementById('sched-day-action');
  const schedNightAction = document.getElementById('sched-night-action');
  const schedClockDisplay = document.getElementById('sched-clock-display');
  const schedStateSummary = document.getElementById('sched-state-summary');
  const qbScheduleText = document.getElementById('qb-schedule-text');
  const btnSaveSchedule = document.getElementById('btn-save-schedule');

  schedMasterEnable.checked = state.schedEnabled;
  schedStartTime.value = state.schedStartTime;
  schedEndTime.value = state.schedEndTime;
  schedDayAction.value = state.schedDayAction;
  schedNightAction.value = state.schedNightAction;

  schedMasterEnable.addEventListener('change', () => {
    state.schedEnabled = schedMasterEnable.checked;
    schedEnableLabel.textContent = state.schedEnabled ? 'Active' : 'Disabled';
    checkScheduleStatus();
  });

  function isCurrentlyDaytime() {
    const now = new Date();
    const cur = now.getHours() * 60 + now.getMinutes();
    const [sh, sm] = state.schedStartTime.split(':').map(Number);
    const [eh, em] = state.schedEndTime.split(':').map(Number);
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    return startMin <= endMin ? (cur >= startMin && cur < endMin) : (cur >= startMin || cur < endMin);
  }

  function checkScheduleStatus() {
    const now = new Date();
    if (schedClockDisplay) schedClockDisplay.textContent = now.toLocaleTimeString();

    if (!state.schedEnabled) {
      if (schedStateSummary) schedStateSummary.textContent = 'Schedule disabled — continuous 24/7 cooling.';
      if (qbScheduleText) qbScheduleText.textContent = 'Schedule: Disabled (24/7 active)';
      return;
    }

    if (isCurrentlyDaytime()) {
      if (schedStateSummary) {
        schedStateSummary.textContent = `Daytime Solar Window Active: ${state.schedDayAction === 'auto' ? 'Auto Smart Curve' : '100% Turbo'} until ${state.schedEndTime}.`;
      }
      if (qbScheduleText) {
        qbScheduleText.textContent = `Schedule: Daytime Active (${state.schedStartTime} – ${state.schedEndTime})`;
      }
    } else {
      if (schedStateSummary) {
        schedStateSummary.textContent = `Nighttime Window: Exhaust fans ${state.schedNightAction === 'off' ? 'OFF (0%)' : 'Quiet Eco (25%)'} until ${state.schedStartTime}.`;
      }
      if (qbScheduleText) {
        qbScheduleText.textContent = `Schedule: Night Resting (${state.schedNightAction === 'off' ? 'Fans OFF' : 'Eco 25%'})`;
      }
    }

    if (state.mode === 'schedule' && state.connMode === 'sim') {
      const prev = state.fanPercent;
      calculateAutoFanSpeed();
      if (prev !== state.fanPercent) updateUI();
    }
  }

  setInterval(checkScheduleStatus, 1000);
  checkScheduleStatus();

  btnSaveSchedule.addEventListener('click', () => {
    state.schedEnabled = schedMasterEnable.checked;
    state.schedStartTime = schedStartTime.value;
    state.schedEndTime = schedEndTime.value;
    state.schedDayAction = schedDayAction.value;
    state.schedNightAction = schedNightAction.value;

    localStorage.setItem('nitrocool_sched_enabled', state.schedEnabled.toString());
    localStorage.setItem('nitrocool_sched_start', state.schedStartTime);
    localStorage.setItem('nitrocool_sched_end', state.schedEndTime);
    localStorage.setItem('nitrocool_sched_day_action', state.schedDayAction);
    localStorage.setItem('nitrocool_sched_night_action', state.schedNightAction);

    sendToEsp32({
      schedEnabled: state.schedEnabled,
      schedStartTime: state.schedStartTime,
      schedEndTime: state.schedEndTime,
      schedDayAction: state.schedDayAction,
      schedNightAction: state.schedNightAction
    });

    showToast('Daily Solar Schedule synced to Device');
    checkScheduleStatus();
    updateUI();
  });

  // =========================================================================
  // 12. LIVE NEON TICKING TELEMETRY CHART (WITH REAL-TIME FLUCTUATION)
  // =========================================================================
  const chartCanvas = document.getElementById('simple-chart');
  const chartCtx = chartCanvas ? chartCanvas.getContext('2d') : null;

  function recordChartPoint() {
    const nowLabel = new Date().toLocaleTimeString([], { minute: '2-digit', second: '2-digit' });
    state.chartHistory.push({
      temp: state.temp,
      fan: state.fanPercent,
      label: nowLabel
    });
    if (state.chartHistory.length > 60) state.chartHistory.shift();
    if (document.getElementById('view-fans').classList.contains('active')) renderSimpleChart();
  }

  function renderSimpleChart() {
    if (!chartCtx) return;
    const w = chartCanvas.width;
    const h = chartCanvas.height;
    const pad = { top: 18, right: 54, bottom: 26, left: 16 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    chartCtx.clearRect(0, 0, w, h);

    // Dark neon telemetry grid
    chartCtx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    chartCtx.lineWidth = 1;
    chartCtx.font = '600 10px "JetBrains Mono", monospace';
    chartCtx.fillStyle = 'rgba(180, 190, 210, 0.75)';
    chartCtx.textAlign = 'left';

    // Horizontal grid + Right-side °C Y-axis ticks (like live monitor)
    for (let temp = 25; temp <= 75; temp += 10) {
      const norm = (temp - 25) / 50;
      const y = pad.top + plotH - norm * plotH;
      chartCtx.beginPath();
      chartCtx.moveTo(pad.left, y);
      chartCtx.lineTo(pad.left + plotW, y);
      chartCtx.stroke();
      chartCtx.fillText(`${temp}°C`, pad.left + plotW + 8, y + 3);
    }

    // Vertical grid lines
    const vCols = 6;
    for (let c = 0; c <= vCols; c++) {
      const x = pad.left + (c / vCols) * plotW;
      chartCtx.beginPath();
      chartCtx.moveTo(x, pad.top);
      chartCtx.lineTo(x, pad.top + plotH);
      chartCtx.stroke();
    }

    const history = state.chartHistory;
    if (history.length < 2) return;

    // Bottom time labels
    chartCtx.textAlign = 'center';
    chartCtx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    [0, Math.floor(history.length / 2), history.length - 1].forEach(idx => {
      const x = pad.left + (idx / (history.length - 1)) * plotW;
      if (history[idx].label) chartCtx.fillText(history[idx].label, x, h - 7);
    });

    // Helper to plot neon glowing trace + area fill + live pulsing beacon dot
    function drawNeonTrace(getNorm, color, glowColor, fillTop, dashed) {
      chartCtx.save();
      const pts = history.map((pt, i) => ({
        x: pad.left + (i / (history.length - 1)) * plotW,
        y: pad.top + plotH - Math.max(0, Math.min(1, getNorm(pt))) * plotH
      }));

      // Soft neon area gradient under line
      if (fillTop) {
        const areaGrad = chartCtx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
        areaGrad.addColorStop(0, fillTop);
        areaGrad.addColorStop(1, 'rgba(0,0,0,0)');
        chartCtx.beginPath();
        pts.forEach((p, i) => (i === 0 ? chartCtx.moveTo(p.x, p.y) : chartCtx.lineTo(p.x, p.y)));
        chartCtx.lineTo(pts[pts.length - 1].x, pad.top + plotH);
        chartCtx.lineTo(pts[0].x, pad.top + plotH);
        chartCtx.closePath();
        chartCtx.fillStyle = areaGrad;
        chartCtx.fill();
      }

      // Neon glowing stroke
      if (dashed) chartCtx.setLineDash([5, 4]);
      chartCtx.strokeStyle = color;
      chartCtx.lineWidth = 2.5;
      chartCtx.shadowColor = glowColor;
      chartCtx.shadowBlur = 12;
      chartCtx.beginPath();
      pts.forEach((p, i) => (i === 0 ? chartCtx.moveTo(p.x, p.y) : chartCtx.lineTo(p.x, p.y)));
      chartCtx.stroke();
      chartCtx.setLineDash([]);

      // Live rightmost pulsing beacon dot
      const last = pts[pts.length - 1];
      chartCtx.beginPath();
      chartCtx.arc(last.x, last.y, 7, 0, Math.PI * 2);
      chartCtx.fillStyle = glowColor;
      chartCtx.globalAlpha = 0.28;
      chartCtx.fill();

      chartCtx.globalAlpha = 1;
      chartCtx.beginPath();
      chartCtx.arc(last.x, last.y, 3.6, 0, Math.PI * 2);
      chartCtx.fillStyle = '#ffffff';
      chartCtx.fill();
      chartCtx.strokeStyle = color;
      chartCtx.lineWidth = 2;
      chartCtx.stroke();
      chartCtx.restore();
    }

    // 1. Exhaust Fan Speed (Neon Cyber Cyan #00f0ff)
    drawNeonTrace(
      pt => pt.fan / 100,
      '#00f0ff',
      'rgba(0, 240, 255, 0.9)',
      'rgba(0, 240, 255, 0.12)',
      false
    );

    // 2. Heatsink Temp (Neon Solar Orange #ff5e00)
    drawNeonTrace(
      pt => (pt.temp - 25) / 50,
      '#ff5e00',
      'rgba(255, 94, 0, 0.95)',
      'rgba(255, 94, 0, 0.18)',
      false
    );
  }

  const btnChartClear = document.getElementById('btn-chart-clear');
  if (btnChartClear) {
    btnChartClear.addEventListener('click', () => {
      state.chartHistory = [];
      renderSimpleChart();
    });
  }

  // =========================================================================
  // 13. NATIVE BROWSER / PWA NOTIFICATIONS & SYSTEM ALERT LOG
  // =========================================================================
  const cfgAlertTemp = document.getElementById('cfg-alert-temp');
  const cfgAlertTempDisplay = document.getElementById('cfg-alert-temp-display');
  const btnEnableNotif = document.getElementById('btn-enable-notif');
  const btnSaveAlerts = document.getElementById('btn-save-alerts');
  const btnTestAlert = document.getElementById('btn-test-alert');
  const notifPermBadge = document.getElementById('notif-perm-badge');
  const statAlertsState = document.getElementById('stat-alerts-state');
  const alertLogList = document.getElementById('telegram-log-list');

  // Register PWA Service Worker (works on HTTPS / Railway / localhost)
  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => { });
  }

  function updateNotifBadge() {
    if (!notifPermBadge) return;
    if (!('Notification' in window)) {
      notifPermBadge.textContent = 'Unsupported';
      notifPermBadge.className = 'status-pill pill-cool';
    } else if (Notification.permission === 'granted') {
      notifPermBadge.textContent = 'Pop-Ups Active';
      notifPermBadge.className = 'status-pill pill-safe';
      if (btnEnableNotif) btnEnableNotif.textContent = 'Pop-Up Alerts Enabled';
    } else if (Notification.permission === 'denied') {
      notifPermBadge.textContent = 'Blocked in Browser';
      notifPermBadge.className = 'status-pill pill-danger';
    } else {
      notifPermBadge.textContent = 'Click Enable';
      notifPermBadge.className = 'status-pill pill-accent';
    }
  }

  async function fireNativeNotification(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg && reg.showNotification) {
        reg.showNotification(title, {
          body,
          icon: 'assets/solarcool-logo.svg',
          badge: 'assets/solarcool-logo.svg',
          vibrate: [200, 100, 200]
        });
      } else {
        new Notification(title, { body, icon: 'assets/solarcool-logo.svg' });
      }
    } catch {
      try { new Notification(title, { body }); } catch { }
    }
  }

  if (cfgAlertTemp) {
    cfgAlertTemp.value = state.alertTemp;
    cfgAlertTempDisplay.textContent = `${state.alertTemp}°C`;
    statAlertsState.textContent = `Armed (${state.alertTemp}°C)`;

    cfgAlertTemp.addEventListener('input', (e) => {
      state.alertTemp = parseFloat(e.target.value);
      cfgAlertTempDisplay.textContent = `${state.alertTemp}°C`;
      threshAlertSlider.value = state.alertTemp;
      threshAlertVal.textContent = `${state.alertTemp}°C`;
    });
  }

  if (btnEnableNotif) {
    btnEnableNotif.addEventListener('click', async () => {
      if (!('Notification' in window)) {
        showToast('Your browser does not support native notifications');
        return;
      }
      const perm = await Notification.requestPermission();
      updateNotifBadge();
      if (perm === 'granted') {
        showToast('Native notifications enabled!');
        fireNativeNotification('SolarCool 25kW Alerts Active', 'You will receive instant pop-ups for high heatsink temperature or sensor faults.');
        addAlertLog('Native browser/phone notifications enabled.');
      } else {
        showToast('Notification permission was not granted');
      }
    });
  }

  if (btnSaveAlerts) {
    btnSaveAlerts.addEventListener('click', () => {
      state.alertTemp = parseFloat(cfgAlertTemp.value);
      localStorage.setItem('nitrocool_alert_temp', state.alertTemp.toString());
      statAlertsState.textContent = `Armed (${state.alertTemp}°C)`;
      sendToEsp32({ alertTemp: state.alertTemp });
      showToast(`Alarm threshold (${state.alertTemp}°C) synced to Device`);
      addAlertLog(`High-temp alarm threshold set to ${state.alertTemp}°C.`);
    });
  }

  if (btnTestAlert) {
    btnTestAlert.addEventListener('click', async () => {
      if ('Notification' in window && Notification.permission !== 'granted') {
        await Notification.requestPermission();
        updateNotifBadge();
      }
      const body = `Heatsink: ${state.temp.toFixed(1)}°C • Exhaust Array: ${state.fanPercent}% (${state.fanRpm} RPM)`;
      fireNativeNotification('SolarCool 25kW — Test Alert', body);
      showToast('Test pop-up notification triggered');
      addAlertLog(`Test notification sent (${state.temp.toFixed(1)}°C).`);
    });
  }

  function addAlertLog(text, timeLabel = null) {
    if (!alertLogList) return;
    const li = document.createElement('li');
    li.className = 'alert-log-item';
    const tStr = timeLabel || new Date().toLocaleTimeString();
    li.innerHTML = `<span class="log-time">${tStr}</span><span>${text}</span>`;
    alertLogList.prepend(li);
  }

  updateNotifBadge();

  // =========================================================================
  // 14. LIVE ESP32 REST SYNC & CONNECTION MODAL
  // =========================================================================
  const modalConn = document.getElementById('modal-conn');
  const btnToggleConn = document.getElementById('btn-toggle-connection');
  const btnCloseModal = document.getElementById('btn-close-modal');
  const selectMode = document.getElementById('select-mode');
  const espIpGroup = document.getElementById('esp-ip-group');
  const fbConfigGroup = document.getElementById('firebase-config-group');
  const fbSignedInBox = document.getElementById('fb-signed-in-box');
  const fbLoginFields = document.getElementById('fb-login-fields');
  const btnFbSignout = document.getElementById('btn-fb-signout');
  const inputEspIp = document.getElementById('input-esp-ip');
  const inputFbEmail = document.getElementById('input-fb-email');
  const inputFbPass = document.getElementById('input-fb-pass');
  const btnSaveConn = document.getElementById('btn-save-conn');
  const connText = document.getElementById('conn-text');
  const connDot = document.getElementById('conn-dot');
  const authGateForm = document.getElementById('auth-gate-form');
  const gateEmailInput = document.getElementById('gate-email');
  const gatePassInput = document.getElementById('gate-password');
  const gateErrorBox = document.getElementById('gate-error');
  const btnGateSignIn = document.getElementById('btn-gate-signin');
  const btnToggleGatePass = document.getElementById('btn-toggle-gate-pass');
  const fbLastSyncEl = document.getElementById('fb-last-sync');
  let espPollTimer = null;
  let lastSyncTime = null;
  let lastEspUptime = null;
  let lastUptimeChangedAt = 0;
  let espIsOnline = false;
  let lastUserCommandAt = 0;
  let pendingMode = null;

  if (btnToggleGatePass && gatePassInput) {
    btnToggleGatePass.addEventListener('click', () => {
      const isHidden = gatePassInput.type === 'password';
      gatePassInput.type = isHidden ? 'text' : 'password';
      const eyeOpen = btnToggleGatePass.querySelector('.eye-open');
      const eyeClosed = btnToggleGatePass.querySelector('.eye-closed');
      if (eyeOpen) eyeOpen.style.display = isHidden ? 'none' : 'block';
      if (eyeClosed) eyeClosed.style.display = isHidden ? 'block' : 'none';
    });
  }

  function updateLastSyncLabel() {
    if (!fbLastSyncEl) return;
    if (!lastSyncTime) {
      fbLastSyncEl.textContent = 'Waiting for Device sync...';
      return;
    }
    if (!espIsOnline && state.connMode === 'firebase') {
      fbLastSyncEl.textContent = 'Device is Offline (no signal)';
      return;
    }
    const sec = Math.max(0, Math.round((Date.now() - lastSyncTime) / 1000));
    fbLastSyncEl.textContent = sec < 5
      ? 'Device synced just now'
      : `Last Device sync: ${sec}s ago`;
  }
  setInterval(updateLastSyncLabel, 2000);

  function unlockDashboard() {
    document.body.classList.remove('auth-locked');
  }

  function lockDashboard() {
    document.body.classList.add('auth-locked');
    if (modalConn) modalConn.style.display = 'none';
    if (espPollTimer) {
      clearInterval(espPollTimer);
      espPollTimer = null;
    }
  }

  function friendlyAuthError(raw) {
    const msg = (raw || '').toUpperCase();
    if (msg.includes('INVALID_LOGIN_CREDENTIALS') || msg.includes('INVALID_PASSWORD') || msg.includes('EMAIL_NOT_FOUND')) {
      return 'Incorrect email or password. Please try again.';
    }
    if (msg.includes('TOO_MANY_ATTEMPTS')) {
      return 'Too many attempts. Please wait a minute and try again.';
    }
    return raw || 'Sign in failed. Please check your connection.';
  }

  if (authGateForm) {
    authGateForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = gateEmailInput ? gateEmailInput.value.trim() : '';
      const pass = gatePassInput ? gatePassInput.value : '';
      if (!email || !pass) return;

      if (gateErrorBox) gateErrorBox.style.display = 'none';
      if (btnGateSignIn) {
        btnGateSignIn.disabled = true;
        btnGateSignIn.textContent = 'Signing in...';
      }

      try {
        await firebaseSignInWithPassword(email, pass);
        // Immediately wipe email & password from inputs — never saved!
        if (gateEmailInput) gateEmailInput.value = '';
        if (gatePassInput) gatePassInput.value = '';
        state.connMode = 'firebase';
        localStorage.setItem('nitrocool_conn_mode', 'firebase');
        unlockDashboard();
        applyConnectionMode();
        updateUI();
        if (typeof loadHistoryData === 'function') loadHistoryData();
        showToast('Signed in securely! Welcome back.');
      } catch (err) {
        if (gateErrorBox) {
          gateErrorBox.textContent = friendlyAuthError(err.message);
          gateErrorBox.style.display = 'block';
        }
      } finally {
        if (btnGateSignIn) {
          btnGateSignIn.disabled = false;
          btnGateSignIn.textContent = 'Sign In & Unlock';
        }
      }
    });
  }

  async function firebaseSignInWithPassword(email, password) {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(FB_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const data = await res.json();
    if (!res.ok || !data.idToken || !data.refreshToken) {
      throw new Error(data.error?.message || 'Invalid email or password');
    }
    state.fbIdToken = data.idToken;
    state.fbRefreshToken = data.refreshToken;
    state.fbTokenAt = Date.now();
    // Store ONLY the opaque refresh token — NEVER the email or password!
    localStorage.setItem('solarcool_fb_refresh', data.refreshToken);
    return state.fbIdToken;
  }

  async function ensureFirebaseAuth() {
    if (state.fbIdToken && (Date.now() - state.fbTokenAt < 50 * 60 * 1000)) {
      return state.fbIdToken;
    }
    if (!state.fbRefreshToken) {
      throw new Error('Sign in required');
    }
    const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(FB_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(state.fbRefreshToken)}`
    });
    const data = await res.json();
    if (!res.ok || !data.id_token) {
      state.fbRefreshToken = '';
      localStorage.removeItem('solarcool_fb_refresh');
      lockDashboard();
      throw new Error('Session expired — please sign in again');
    }
    state.fbIdToken = data.id_token;
    state.fbRefreshToken = data.refresh_token || state.fbRefreshToken;
    state.fbTokenAt = Date.now();
    localStorage.setItem('solarcool_fb_refresh', state.fbRefreshToken);
    return state.fbIdToken;
  }

  async function sendToEsp32(payload) {
    if (state.connMode === 'firebase') {
      try {
        const token = await ensureFirebaseAuth();
        await fetch(`${FB_DB_URL}/solarcool/command.json?auth=${encodeURIComponent(token)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch (err) {
        console.warn('[Cloud Control] Failed:', err.message);
      }
      return;
    }

    if (state.connMode !== 'esp' || !state.espIp) return;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      await fetch(`http://${state.espIp}/api/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
    } catch (err) {
      console.warn('[ESP32 Direct] Dispatch failed:', err.message);
    }
  }

  async function pollEsp32Status() {
    if (state.connMode === 'firebase') {
      try {
        const token = await ensureFirebaseAuth();
        const res = await fetch(`${FB_DB_URL}/solarcool/status.json?auth=${encodeURIComponent(token)}`);
        if (res.status === 401) { state.fbIdToken = ''; throw new Error('Re-auth'); }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        if (!data) {
          espIsOnline = false;
          connText.textContent = 'Waiting Device';
          connDot.className = 'pill-dot';
          return;
        }

        // True ESP32 Heartbeat Detection:
        // 1) If firmware includes Firebase server timestamp (lastSeen), check age immediately
        // 2) Also track data.uptime advancing every ~4s; if frozen > 14s, ESP32 is powered off!
        const nowMs = Date.now();
        let isFresh = true;

        if (typeof data.lastSeen === 'number') {
          isFresh = (nowMs - data.lastSeen) < 16000;
        }
        if (typeof data.uptime === 'number') {
          if (lastEspUptime === null) {
            lastEspUptime = data.uptime;
            lastUptimeChangedAt = nowMs;
            // If no lastSeen timestamp yet, wait for uptime to tick once before confirming online
            if (typeof data.lastSeen !== 'number') isFresh = false;
          } else if (data.uptime !== lastEspUptime) {
            lastEspUptime = data.uptime;
            lastUptimeChangedAt = nowMs;
            isFresh = true;
          } else if (nowMs - lastUptimeChangedAt >= 14000) {
            isFresh = false;
          }
        }

        espIsOnline = isFresh;
        if (isFresh) {
          connText.textContent = 'Cloud Live';
          connDot.className = 'pill-dot live';
        } else {
          connText.textContent = 'Device Offline';
          connDot.className = 'pill-dot offline';
        }
        applyRemoteTelemetry(data);
      } catch (err) {
        connText.textContent = state.fbRefreshToken ? 'Cloud Offline' : 'Sign In';
        connDot.className = 'pill-dot';
      }
      return;
    }

    if (state.connMode !== 'esp' || !state.espIp) return;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`http://${state.espIp}/api/status`, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      connText.textContent = `Device (${state.espIp})`;
      connDot.className = 'pill-dot live';
      applyRemoteTelemetry(data);
    } catch {
      connText.textContent = `Offline (${state.espIp})`;
      connDot.className = 'pill-dot';
    }
  }

  function applyRemoteTelemetry(data) {
    if (espIsOnline || state.connMode === 'esp') {
      lastSyncTime = Date.now();
    }
    updateLastSyncLabel();
    if (typeof data.temp === 'number') {
      state.temp = data.temp;
    }

    // Optimistic UI Guard: ignore stale mode/fanSpeed from Firebase for 6s after user tap
    // so the orange highlight never flickers off while the ESP32 is applying the command
    const inCommandGrace = (Date.now() - lastUserCommandAt) < 6500;
    if (pendingMode && data.mode === pendingMode) {
      pendingMode = null; // ESP32 confirmed our command!
    }

    if (!inCommandGrace || !pendingMode) {
      if (typeof data.fanSpeed === 'number') state.fanPercent = data.fanSpeed;
      if (data.mode && data.mode !== state.mode) {
        state.mode = data.mode;
        updateModeButtonsUI(data.mode);
      }
    }
    if (data.alertActive && !state.localHighAlertFired) {
      state.localHighAlertFired = true;
      const msg = data.sensorOk === false
        ? 'Hardware Fault: DS18B20 probe disconnected! Exhaust at 100%.'
        : `Critical High Temp: Heatsink reached ${state.temp.toFixed(1)}°C!`;
      fireNativeNotification('SolarCool 25kW Warning', msg);
      addAlertLog(msg);
    } else if (!data.alertActive && state.localHighAlertFired) {
      state.localHighAlertFired = false;
      addAlertLog(`Inverter cooled safely to ${state.temp.toFixed(1)}°C.`);
    }
    updateUI();
  }

  function syncModalFieldVisibility() {
    const isFb = selectMode.value === 'firebase';
    espIpGroup.style.display = selectMode.value === 'esp' ? 'flex' : 'none';
    if (fbConfigGroup) fbConfigGroup.style.display = isFb ? 'flex' : 'none';

    const signedIn = !!state.fbRefreshToken;
    if (fbSignedInBox) fbSignedInBox.style.display = signedIn ? 'flex' : 'none';
    if (fbLoginFields) fbLoginFields.style.display = signedIn ? 'none' : 'flex';
  }

  function applyConnectionMode() {
    if (espPollTimer) {
      clearInterval(espPollTimer);
      espPollTimer = null;
    }
    selectMode.value = state.connMode;
    inputEspIp.value = state.espIp;
    syncModalFieldVisibility();

    if (state.connMode === 'firebase') {
      connText.textContent = state.fbRefreshToken ? 'Connecting...' : 'Sign In';
      connDot.className = state.fbRefreshToken ? 'pill-dot live' : 'pill-dot';
      if (state.fbRefreshToken) {
        pollEsp32Status();
        espPollTimer = setInterval(pollEsp32Status, 3000);
      }
    } else {
      connText.textContent = `Device (${state.espIp})`;
      connDot.className = 'pill-dot live';
      pollEsp32Status();
      espPollTimer = setInterval(pollEsp32Status, 2000);
    }
  }

  if (btnFbSignout) {
    btnFbSignout.addEventListener('click', () => {
      state.fbRefreshToken = '';
      state.fbIdToken = '';
      localStorage.removeItem('solarcool_fb_refresh');
      if (inputFbEmail) inputFbEmail.value = '';
      if (inputFbPass) inputFbPass.value = '';
      if (gateEmailInput) gateEmailInput.value = '';
      if (gatePassInput) gatePassInput.value = '';
      syncModalFieldVisibility();
      lockDashboard();
      showToast('Signed out securely');
    });
  }

  btnToggleConn.addEventListener('click', () => {
    selectMode.value = state.connMode;
    inputEspIp.value = state.espIp;
    // Always clear password/email inputs on modal open so nothing is ever exposed
    if (inputFbEmail) inputFbEmail.value = '';
    if (inputFbPass) inputFbPass.value = '';
    syncModalFieldVisibility();
    modalConn.style.display = 'flex';
  });
  btnCloseModal.addEventListener('click', () => { modalConn.style.display = 'none'; });
  selectMode.addEventListener('change', syncModalFieldVisibility);

  btnSaveConn.addEventListener('click', async () => {
    const chosenMode = selectMode.value;
    state.espIp = inputEspIp.value.trim();
    localStorage.setItem('nitrocool_esp_ip', state.espIp);

    if (chosenMode === 'firebase' && !state.fbRefreshToken) {
      const email = inputFbEmail ? inputFbEmail.value.trim() : '';
      const pass = inputFbPass ? inputFbPass.value : '';
      if (!email || !pass) {
        showToast('Please enter your email and password');
        return;
      }
      btnSaveConn.textContent = 'Signing in...';
      try {
        await firebaseSignInWithPassword(email, pass);
        // Immediately wipe email & password from inputs after login!
        inputFbEmail.value = '';
        inputFbPass.value = '';
        showToast('Signed in securely! Credentials cleared.');
      } catch (err) {
        showToast(`Login failed: ${err.message}`);
        btnSaveConn.textContent = 'Apply Connection';
        return;
      } finally {
        btnSaveConn.textContent = 'Apply Connection';
      }
    }

    state.connMode = chosenMode;
    localStorage.setItem('nitrocool_conn_mode', state.connMode);
    applyConnectionMode();
    if (state.connMode === 'esp') showToast(`Connecting to Device at ${state.espIp}...`);
    modalConn.style.display = 'none';
  });

  // Toast helper
  let toastTimer = null;
  function showToast(message) {
    const toast = document.getElementById('nitro-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  // Seed initial chart points with subtle natural variation
  for (let i = 0; i < 30; i++) {
    const t = new Date(Date.now() - (30 - i) * 1000);
    state.chartHistory.push({
      temp: parseFloat((45.5 + Math.sin(i * 0.35) * 1.4 + (Math.random() - 0.5) * 0.6).toFixed(1)),
      fan: 65,
      label: t.toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })
    });
  }

  // =========================================================================
  // 15. THERMAL | COOLING HISTORY AREA GRAPH (HOUR / DAY / MONTH / YEAR)
  // =========================================================================
  const histCanvas = document.getElementById('history-area-chart');
  const histCtx = histCanvas ? histCanvas.getContext('2d') : null;
  const histDateLabel = document.getElementById('hist-date-label');
  const btnHistPrev = document.getElementById('btn-hist-prev');
  const btnHistNext = document.getElementById('btn-hist-next');
  const histUnitTag = document.getElementById('hist-unit-tag');
  const histHoverReadout = document.getElementById('hist-hover-readout');
  const histEmptyMsg = document.getElementById('hist-empty-msg');
  const histPeriodTabs = document.querySelectorAll('.hp-tab');
  const histMetricPills = document.querySelectorAll('.hm-pill');

  const histState = {
    period: 'hour', // 'hour' | 'day' | 'month' | 'year'
    metric: 'temp', // 'temp' | 'fan'
    date: new Date(),
    points: [],
    hoverIndex: -1,
    sessionPoints: [] // Live points collected in this browser session
  };

  function formatYMD(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function isSameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function updateHistoryDateUI() {
    const d = histState.date;
    const today = new Date();
    if (histDateLabel) {
      if (histState.period === 'month') {
        histDateLabel.textContent = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      } else if (histState.period === 'year') {
        histDateLabel.textContent = `${d.getFullYear()}`;
      } else {
        histDateLabel.textContent = formatYMD(d);
      }
    }
    if (btnHistNext) {
      if (histState.period === 'year') {
        btnHistNext.disabled = d.getFullYear() >= today.getFullYear();
      } else if (histState.period === 'month') {
        btnHistNext.disabled = (d.getFullYear() > today.getFullYear()) ||
          (d.getFullYear() === today.getFullYear() && d.getMonth() >= today.getMonth());
      } else {
        btnHistNext.disabled = formatYMD(d) >= formatYMD(today);
      }
    }
    if (histUnitTag) {
      histUnitTag.textContent = histState.metric === 'temp' ? '°C' : 'Fan %';
    }
  }

  async function loadHistoryData() {
    updateHistoryDateUI();
    histState.hoverIndex = -1;
    const d = histState.date;
    const ymd = formatYMD(d);

    let loaded = [];
    if (state.connMode === 'firebase' && state.fbRefreshToken) {
      try {
        const token = await ensureFirebaseAuth();
        if (histState.period === 'hour' || histState.period === 'day') {
          const res = await fetch(`${FB_DB_URL}/solarcool/history/${ymd}.json?auth=${encodeURIComponent(token)}`);
          const raw = res.ok ? await res.json() : null;
          if (raw && typeof raw === 'object') {
            const keys = Object.keys(raw).sort();
            loaded = keys.map(k => ({
              label: k.length === 4 ? `${k.slice(0, 2)}:${k.slice(2)}` : k,
              temp: Number(raw[k].t ?? 0),
              fan: Number(raw[k].f ?? 0)
            }));
            if (histState.period === 'hour' && loaded.length > 24) {
              loaded = loaded.slice(-24);
            }
          }
        } else if (histState.period === 'month') {
          const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
          const res = await fetch(`${FB_DB_URL}/solarcool/history.json?auth=${encodeURIComponent(token)}&orderBy="$key"&startAt="${ym}-01"&endAt="${ym}-31"`);
          const raw = res.ok ? await res.json() : null;
          if (raw && typeof raw === 'object') {
            Object.keys(raw).sort().forEach(dayKey => {
              const entries = Object.values(raw[dayKey] || {});
              if (!entries.length) return;
              const peakT = Math.max(...entries.map(e => Number(e.t ?? 0)));
              const avgF = Math.round(entries.reduce((s, e) => s + Number(e.f ?? 0), 0) / entries.length);
              loaded.push({ label: dayKey.slice(8), temp: peakT, fan: avgF });
            });
          }
        } else if (histState.period === 'year') {
          const yr = `${d.getFullYear()}`;
          const res = await fetch(`${FB_DB_URL}/solarcool/history.json?auth=${encodeURIComponent(token)}&orderBy="$key"&startAt="${yr}-01-01"&endAt="${yr}-12-31"`);
          const raw = res.ok ? await res.json() : null;
          if (raw && typeof raw === 'object') {
            const months = {};
            Object.keys(raw).forEach(dayKey => {
              const m = dayKey.slice(5, 7);
              const entries = Object.values(raw[dayKey] || {});
              if (!entries.length) return;
              if (!months[m]) months[m] = { tSum: 0, fSum: 0, count: 0 };
              entries.forEach(e => {
                months[m].tSum += Number(e.t ?? 0);
                months[m].fSum += Number(e.f ?? 0);
                months[m].count++;
              });
            });
            const mNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            Object.keys(months).sort().forEach(m => {
              const bucket = months[m];
              loaded.push({
                label: mNames[parseInt(m, 10) - 1] || m,
                temp: parseFloat((bucket.tSum / bucket.count).toFixed(1)),
                fan: Math.round(bucket.fSum / bucket.count)
              });
            });
          }
        }
      } catch (err) {
        console.warn('[History Fetch]', err.message);
      }
    }

    // If viewing Today and Firebase history hasn't been logged yet, show live session points
    if (!loaded.length && (histState.period === 'hour' || histState.period === 'day') && isSameDay(d, new Date())) {
      loaded = histState.sessionPoints.slice();
    }

    histState.points = loaded;
    renderHistoryChart();
  }

  function renderHistoryChart() {
    if (!histCtx || !histCanvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = histCanvas.getBoundingClientRect();
    const cssW = Math.max(300, rect.width || 600);
    const cssH = Math.max(200, rect.height || 230);
    if (histCanvas.width !== Math.round(cssW * dpr) || histCanvas.height !== Math.round(cssH * dpr)) {
      histCanvas.width = Math.round(cssW * dpr);
      histCanvas.height = Math.round(cssH * dpr);
    }

    histCtx.save();
    histCtx.scale(dpr, dpr);
    histCtx.clearRect(0, 0, cssW, cssH);

    const isLight = state.theme === 'light';
    const gridColor = isLight ? 'rgba(17, 24, 39, 0.08)' : 'rgba(255, 255, 255, 0.08)';
    const textColor = isLight ? '#64748b' : '#94a3b8';
    const isTemp = histState.metric === 'temp';
    const lineColor = isTemp ? '#10b981' : '#38bdf8';
    const fillTop = isTemp ? 'rgba(52, 211, 153, 0.62)' : 'rgba(56, 189, 248, 0.55)';
    const fillBot = isTemp ? 'rgba(52, 211, 153, 0.08)' : 'rgba(56, 189, 248, 0.06)';

    const pad = { top: 14, right: 14, bottom: 28, left: 42 };
    const plotW = cssW - pad.left - pad.right;
    const plotH = cssH - pad.top - pad.bottom;

    const minVal = isTemp ? 10 : 0;
    const maxVal = 100;
    const ySteps = [0, 0.2, 0.4, 0.6, 0.8, 1];

    // Horizontal grid + Left Y-axis ticks (Solis/SolarMan style)
    histCtx.font = '600 10px "JetBrains Mono", monospace';
    histCtx.strokeStyle = gridColor;
    histCtx.lineWidth = 1;
    histCtx.fillStyle = textColor;
    histCtx.textAlign = 'right';
    ySteps.forEach(s => {
      const val = Math.round(minVal + s * (maxVal - minVal));
      const y = pad.top + plotH - s * plotH;
      histCtx.beginPath();
      histCtx.moveTo(pad.left, y);
      histCtx.lineTo(pad.left + plotW, y);
      histCtx.stroke();
      histCtx.fillText(`${val}.0`, pad.left - 6, y + 3);
    });

    // Vertical subtle gridlines
    for (let i = 0; i <= 5; i++) {
      const x = pad.left + (i / 5) * plotW;
      histCtx.beginPath();
      histCtx.moveTo(x, pad.top);
      histCtx.lineTo(x, pad.top + plotH);
      histCtx.stroke();
    }

    const ptsData = histState.points;
    if (histEmptyMsg) {
      histEmptyMsg.style.display = ptsData.length < 2 ? 'flex' : 'none';
    }
    if (ptsData.length < 2) {
      histCtx.restore();
      return;
    }

    const coords = ptsData.map((p, i) => {
      const val = isTemp ? p.temp : p.fan;
      const norm = Math.max(0, Math.min(1, (val - minVal) / (maxVal - minVal)));
      return {
        x: pad.left + (i / (ptsData.length - 1)) * plotW,
        y: pad.top + plotH - norm * plotH,
        raw: p
      };
    });

    // Lush filled mountain area gradient
    const grad = histCtx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
    grad.addColorStop(0, fillTop);
    grad.addColorStop(1, fillBot);

    histCtx.beginPath();
    coords.forEach((c, i) => (i === 0 ? histCtx.moveTo(c.x, c.y) : histCtx.lineTo(c.x, c.y)));
    histCtx.lineTo(coords[coords.length - 1].x, pad.top + plotH);
    histCtx.lineTo(coords[0].x, pad.top + plotH);
    histCtx.closePath();
    histCtx.fillStyle = grad;
    histCtx.fill();

    // Smooth top outline stroke
    histCtx.beginPath();
    coords.forEach((c, i) => (i === 0 ? histCtx.moveTo(c.x, c.y) : histCtx.lineTo(c.x, c.y)));
    histCtx.strokeStyle = lineColor;
    histCtx.lineWidth = 2.2;
    histCtx.lineJoin = 'round';
    histCtx.stroke();

    // Bottom X-axis labels (up to 6 evenly spaced)
    histCtx.fillStyle = textColor;
    histCtx.textAlign = 'center';
    const labelCount = Math.min(6, coords.length);
    for (let i = 0; i < labelCount; i++) {
      const idx = Math.round((i / Math.max(1, labelCount - 1)) * (coords.length - 1));
      const c = coords[idx];
      histCtx.fillText(c.raw.label, c.x, cssH - 8);
    }

    // Hover / Touch inspection vertical crosshair
    if (histState.hoverIndex >= 0 && histState.hoverIndex < coords.length) {
      const c = coords[histState.hoverIndex];
      histCtx.save();
      histCtx.setLineDash([4, 3]);
      histCtx.strokeStyle = lineColor;
      histCtx.lineWidth = 1.2;
      histCtx.beginPath();
      histCtx.moveTo(c.x, pad.top);
      histCtx.lineTo(c.x, pad.top + plotH);
      histCtx.stroke();
      histCtx.setLineDash([]);

      histCtx.beginPath();
      histCtx.arc(c.x, c.y, 5, 0, Math.PI * 2);
      histCtx.fillStyle = '#ffffff';
      histCtx.fill();
      histCtx.strokeStyle = lineColor;
      histCtx.lineWidth = 2.5;
      histCtx.stroke();
      histCtx.restore();

      if (histHoverReadout) {
        histHoverReadout.textContent = `${c.raw.label} • ${c.raw.temp.toFixed(1)}°C • Fan ${c.raw.fan}%`;
      }
    }

    histCtx.restore();
  }

  function handleHistoryInspect(clientX) {
    if (!histCanvas || histState.points.length < 2) return;
    const rect = histCanvas.getBoundingClientRect();
    const padLeft = 42, padRight = 14;
    const plotW = rect.width - padLeft - padRight;
    const relX = Math.max(0, Math.min(plotW, clientX - rect.left - padLeft));
    histState.hoverIndex = Math.round((relX / plotW) * (histState.points.length - 1));
    renderHistoryChart();
  }

  if (histCanvas) {
    histCanvas.addEventListener('mousemove', e => handleHistoryInspect(e.clientX));
    histCanvas.addEventListener('touchmove', e => {
      if (e.touches && e.touches[0]) handleHistoryInspect(e.touches[0].clientX);
    }, { passive: true });
    histCanvas.addEventListener('mouseleave', () => {
      histState.hoverIndex = -1;
      if (histHoverReadout) histHoverReadout.textContent = 'Slide graph to inspect';
      renderHistoryChart();
    });
  }

  histPeriodTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      histPeriodTabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      histState.period = tab.dataset.period;
      loadHistoryData();
    });
  });

  histMetricPills.forEach(pill => {
    pill.addEventListener('click', () => {
      histMetricPills.forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      histState.metric = pill.dataset.metric;
      updateHistoryDateUI();
      renderHistoryChart();
    });
  });

  if (btnHistPrev) {
    btnHistPrev.addEventListener('click', () => {
      const d = new Date(histState.date);
      if (histState.period === 'year') d.setFullYear(d.getFullYear() - 1);
      else if (histState.period === 'month') d.setMonth(d.getMonth() - 1);
      else d.setDate(d.getDate() - 1);
      histState.date = d;
      loadHistoryData();
    });
  }

  if (btnHistNext) {
    btnHistNext.addEventListener('click', () => {
      const d = new Date(histState.date);
      if (histState.period === 'year') d.setFullYear(d.getFullYear() + 1);
      else if (histState.period === 'month') d.setMonth(d.getMonth() + 1);
      else d.setDate(d.getDate() + 1);
      histState.date = d;
      loadHistoryData();
    });
  }

  if (histDateLabel) {
    histDateLabel.addEventListener('click', () => {
      histState.date = new Date();
      loadHistoryData();
    });
  }

  // Record real session points whenever live ESP32 telemetry arrives
  const origApplyRemote = applyRemoteTelemetry;
  applyRemoteTelemetry = function (data) {
    origApplyRemote(data);
    const now = new Date();
    const label = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const last = histState.sessionPoints[histState.sessionPoints.length - 1];
    if (!last || last.label !== label) {
      histState.sessionPoints.push({ label, temp: state.temp, fan: state.fanPercent });
      if (histState.sessionPoints.length > 288) histState.sessionPoints.shift();
      if ((histState.period === 'hour' || histState.period === 'day') && isSameDay(histState.date, now)) {
        if (histState.points.length <= histState.sessionPoints.length) {
          histState.points = histState.sessionPoints.slice();
          renderHistoryChart();
        }
      }
    }
  };

  window.addEventListener('resize', () => renderHistoryChart());

  // Initialize Theme, Connection & UI
  applyTheme(state.theme);
  if (state.fbRefreshToken) {
    unlockDashboard();
    applyConnectionMode();
    updateUI();
    loadHistoryData();
  } else {
    lockDashboard();
  }
});
