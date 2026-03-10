/* =============================================
   Voice Call Sheet Generator — Frontend Logic
   ============================================= */

const micBtn      = document.getElementById('micBtn');
const micIcon     = document.getElementById('micIcon');
const micStatus   = document.getElementById('micStatus');
const micHint     = document.getElementById('micHint');
const transcriptBox = document.getElementById('transcriptBox');
const btnGenerate = document.getElementById('btnGenerate');
const inputPanel  = document.getElementById('inputPanel');
const outputPanel = document.getElementById('outputPanel');
const processingCard  = document.getElementById('processingCard');
const processingTokens = document.getElementById('processingTokens');
const callSheetContainer = document.getElementById('callSheetContainer');
const outputActions = document.getElementById('outputActions');

// ── Speech Recognition ──────────────────────────────────────────────────────

const SpeechRecognition =
  window.SpeechRecognition || window.webkitSpeechRecognition;

let recognition = null;
let isRecording = false;

if (!SpeechRecognition) {
  micStatus.textContent = 'Speech recognition not supported';
  micStatus.className = 'mic-status error';
  micBtn.disabled = true;
  micHint.textContent = 'Please type or paste your production details manually.';
} else {
  recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = 'en-US';

  let finalTranscript = '';

  recognition.onstart = () => {
    isRecording = true;
    micBtn.classList.add('recording');
    micIcon.textContent = '⏹️';
    micStatus.textContent = 'Listening… speak your production details';
    micStatus.className = 'mic-status active';
    micHint.textContent = 'Click the button again to stop recording';
    finalTranscript = transcriptBox.value;
  };

  recognition.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const text = e.results[i][0].transcript;
      if (e.results[i].isFinal) {
        finalTranscript += text + ' ';
      } else {
        interim += text;
      }
    }
    transcriptBox.value = finalTranscript + interim;
    transcriptBox.scrollTop = transcriptBox.scrollHeight;
  };

  recognition.onerror = (e) => {
    let msg = 'Microphone error';
    if (e.error === 'not-allowed')   msg = 'Microphone access denied — please allow in browser settings';
    if (e.error === 'no-speech')     msg = 'No speech detected — try again';
    if (e.error === 'network')       msg = 'Network error during recognition';
    micStatus.textContent = msg;
    micStatus.className = 'mic-status error';
    stopRecording();
  };

  recognition.onend = () => {
    if (isRecording) {
      // Auto-restart for continuous recording
      try { recognition.start(); } catch (_) { stopRecording(); }
    }
  };
}

function stopRecording() {
  isRecording = false;
  if (recognition) {
    try { recognition.stop(); } catch (_) {}
  }
  micBtn.classList.remove('recording');
  micIcon.textContent = '🎤';
  micStatus.textContent = 'Recording stopped — review and generate';
  micStatus.className = 'mic-status';
  micHint.textContent = 'Chrome / Edge recommended for voice input';
}

micBtn.addEventListener('click', () => {
  if (!recognition) return;
  if (isRecording) {
    stopRecording();
  } else {
    try {
      recognition.start();
    } catch (err) {
      micStatus.textContent = 'Could not start microphone: ' + err.message;
      micStatus.className = 'mic-status error';
    }
  }
});

function clearTranscript() {
  transcriptBox.value = '';
  if (isRecording) stopRecording();
  micStatus.textContent = 'Click the microphone to start';
  micStatus.className = 'mic-status';
}

// ── Generate Call Sheet ──────────────────────────────────────────────────────

async function generateCallSheet() {
  const transcript = transcriptBox.value.trim();
  if (!transcript) {
    alert('Please record or type your production details first.');
    return;
  }

  if (isRecording) stopRecording();

  // Switch to output view
  inputPanel.style.display = 'none';
  outputPanel.style.display = 'block';
  processingCard.style.display = 'flex';
  callSheetContainer.style.display = 'none';
  outputActions.style.display = 'none';
  callSheetContainer.innerHTML = '';

  btnGenerate.disabled = true;
  document.getElementById('generateText').textContent = 'Generating…';
  document.getElementById('generateIcon').textContent = '⏳';

  let accum = '';
  let chars = 0;

  try {
    const res = await fetch('/api/generate-callsheet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript })
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Server error');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // keep incomplete line

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const payload = JSON.parse(line.slice(6));

        if (payload.error) {
          throw new Error(payload.error);
        }
        if (payload.chunk) {
          accum += payload.chunk;
          chars += payload.chunk.length;
          processingTokens.textContent = `Processing… (${chars.toLocaleString()} characters received)`;
        }
        if (payload.done && payload.full) {
          accum = payload.full;
        }
      }
    }

    // Parse JSON response
    const jsonStr = extractJSON(accum);
    if (!jsonStr) throw new Error('Could not find JSON in response. Raw: ' + accum.slice(0, 200));
    const data = JSON.parse(jsonStr);

    processingCard.style.display = 'none';
    callSheetContainer.style.display = 'block';
    callSheetContainer.innerHTML = renderCallSheet(data);
    outputActions.style.display = 'flex';

  } catch (err) {
    processingCard.style.display = 'none';
    callSheetContainer.style.display = 'block';
    callSheetContainer.innerHTML = `
      <div class="error-card">
        <strong>Error generating call sheet</strong><br>
        ${escHtml(err.message)}
        <br><br>
        <button class="btn-new" onclick="resetApp()" style="margin-top:8px">Try Again</button>
      </div>`;
    outputActions.style.display = 'none';
  } finally {
    btnGenerate.disabled = false;
    document.getElementById('generateText').textContent = 'Generate Call Sheet';
    document.getElementById('generateIcon').textContent = '⚡';
  }
}

function resetApp() {
  inputPanel.style.display = '';
  outputPanel.style.display = 'none';
  callSheetContainer.innerHTML = '';
}

// ── JSON extraction helper ───────────────────────────────────────────────────

function extractJSON(text) {
  // Try to find a JSON object block
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) return null;
  return text.slice(start, end + 1);
}

// ── Rendering ────────────────────────────────────────────────────────────────

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function val(v) {
  if (!v || v === 'null' || v === 'undefined') return `<span class="value none">—</span>`;
  return `<span class="value">${escHtml(v)}</span>`;
}

function timeBadge(t) {
  if (!t || t === 'null') return '—';
  return `<span class="time-badge">${escHtml(t)}</span>`;
}

function renderCallSheet(d) {
  const p = d.production || {};

  let html = `<div class="callsheet">`;

  // ── Header ──────────────────────────────────────────────────────────────
  html += `
  <div class="cs-header">
    <div class="production-title">${escHtml(p.title || 'CALL SHEET')}</div>
    <div class="cs-meta">
      ${p.date      ? `<span>📅 <strong>${escHtml(p.date)}</strong></span>` : ''}
      ${p.callTime  ? `<span>⏰ Call <strong>${escHtml(p.callTime)}</strong></span>` : ''}
      ${p.wrapTime  ? `<span>🔚 Wrap <strong>${escHtml(p.wrapTime)}</strong></span>` : ''}
      ${p.director  ? `<span>🎬 Dir. <strong>${escHtml(p.director)}</strong></span>` : ''}
      ${p.producer  ? `<span>🎥 Prod. <strong>${escHtml(p.producer)}</strong></span>` : ''}
    </div>
  </div>`;

  html += `<div class="cs-body">`;

  // ── Production Details ──────────────────────────────────────────────────
  html += `
  <div class="cs-section">
    <div class="cs-section-title">📋 Production Details</div>
    <div class="cs-grid-3">
      <div class="cs-field"><label>Director</label>${val(p.director)}</div>
      <div class="cs-field"><label>Producer</label>${val(p.producer)}</div>
      <div class="cs-field"><label>Line Producer</label>${val(p.lineProducer)}</div>
      <div class="cs-field"><label>Shoot Date</label>${val(p.date)}</div>
      <div class="cs-field"><label>General Call</label>${val(p.callTime)}</div>
      <div class="cs-field"><label>Estimated Wrap</label>${val(p.wrapTime)}</div>
    </div>
  </div>`;

  // ── Location ────────────────────────────────────────────────────────────
  html += `
  <div class="cs-section">
    <div class="cs-section-title">📍 Location</div>
    <div class="cs-grid-2">
      <div class="cs-field"><label>Location Name</label>${val(p.location)}</div>
      <div class="cs-field"><label>Address</label>${val(p.address)}</div>
      <div class="cs-field"><label>Nearest Hospital</label>${val(p.nearestHospital)}</div>
      <div class="cs-field"><label>Parking</label>${val(p.parkingNotes)}</div>
    </div>
  </div>`;

  // ── Scenes ──────────────────────────────────────────────────────────────
  if (d.scenes && d.scenes.length > 0) {
    html += `
    <div class="cs-section">
      <div class="cs-section-title">🎞️ Scenes</div>
      <table class="cs-table">
        <thead>
          <tr>
            <th>Scene #</th>
            <th>Description</th>
            <th>Location</th>
            <th>Cast</th>
            <th>Pages</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>`;
    for (const s of d.scenes) {
      html += `<tr>
        <td>${escHtml(s.number || '—')}</td>
        <td>${escHtml(s.description || '—')}</td>
        <td>${escHtml(s.location || '—')}</td>
        <td>${(s.cast || []).map(c => escHtml(c)).join(', ') || '—'}</td>
        <td>${escHtml(s.pages || '—')}</td>
        <td>${escHtml(s.notes || '—')}</td>
      </tr>`;
    }
    html += `</tbody></table></div>`;
  }

  // ── Cast ────────────────────────────────────────────────────────────────
  if (d.cast && d.cast.length > 0) {
    html += `
    <div class="cs-section">
      <div class="cs-section-title">🎭 Cast</div>
      <table class="cs-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Role</th>
            <th>Makeup/Hair</th>
            <th>Call Time</th>
            <th>On Set</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>`;
    for (const c of d.cast) {
      html += `<tr>
        <td><strong>${escHtml(c.name || '—')}</strong></td>
        <td>${escHtml(c.role || '—')}</td>
        <td>${c.makeup ? timeBadge(c.makeup) : '—'}</td>
        <td>${c.callTime ? timeBadge(c.callTime) : '—'}</td>
        <td>${c.onSet ? timeBadge(c.onSet) : '—'}</td>
        <td>${escHtml(c.notes || '—')}</td>
      </tr>`;
    }
    html += `</tbody></table></div>`;
  }

  // ── Crew ────────────────────────────────────────────────────────────────
  if (d.crew && d.crew.length > 0) {
    html += `
    <div class="cs-section">
      <div class="cs-section-title">👷 Crew</div>`;
    for (const dept of d.crew) {
      if (!dept.members || dept.members.length === 0) continue;
      html += `<div class="dept-block">
        <div class="dept-name">${escHtml(dept.department || 'Department')}</div>
        <table class="cs-table">
          <thead>
            <tr><th>Name</th><th>Role</th><th>Call Time</th></tr>
          </thead>
          <tbody>`;
      for (const m of dept.members) {
        html += `<tr>
          <td>${escHtml(m.name || '—')}</td>
          <td>${escHtml(m.role || '—')}</td>
          <td>${m.callTime ? timeBadge(m.callTime) : '—'}</td>
        </tr>`;
      }
      html += `</tbody></table></div>`;
    }
    html += `</div>`;
  }

  // ── Equipment ───────────────────────────────────────────────────────────
  if (d.equipment && d.equipment.length > 0) {
    html += `
    <div class="cs-section">
      <div class="cs-section-title">🎥 Equipment</div>
      <div class="cs-chips">
        ${d.equipment.map(e => `<span class="cs-chip">📦 ${escHtml(e)}</span>`).join('')}
      </div>
    </div>`;
  }

  // ── Catering ────────────────────────────────────────────────────────────
  if (d.catering && (d.catering.breakfast || d.catering.lunch || d.catering.notes)) {
    const cat = d.catering;
    html += `
    <div class="cs-section">
      <div class="cs-section-title">🍽️ Catering</div>
      <div class="cs-grid-3">
        ${cat.breakfast ? `<div class="cs-field"><label>Breakfast</label>${val(cat.breakfast)}</div>` : ''}
        ${cat.lunch     ? `<div class="cs-field"><label>Lunch</label>${val(cat.lunch)}</div>` : ''}
        ${cat.notes     ? `<div class="cs-field"><label>Notes</label>${val(cat.notes)}</div>` : ''}
      </div>
    </div>`;
  }

  // ── Emergency Contacts ──────────────────────────────────────────────────
  if (d.emergencyContacts && d.emergencyContacts.length > 0) {
    html += `
    <div class="cs-section">
      <div class="cs-section-title">🚨 Emergency Contacts</div>
      <table class="cs-table">
        <thead>
          <tr><th>Name</th><th>Role</th><th>Phone</th></tr>
        </thead>
        <tbody>`;
    for (const ec of d.emergencyContacts) {
      html += `<tr>
        <td>${escHtml(ec.name || '—')}</td>
        <td>${escHtml(ec.role || '—')}</td>
        <td>${escHtml(ec.phone || '—')}</td>
      </tr>`;
    }
    html += `</tbody></table></div>`;
  }

  // ── General Notes ───────────────────────────────────────────────────────
  if (d.generalNotes && d.generalNotes.length > 0) {
    html += `
    <div class="cs-section">
      <div class="cs-section-title">📝 General Notes</div>
      <div class="cs-notes">
        ${d.generalNotes.map(n => `<div class="cs-note">${escHtml(n)}</div>`).join('')}
      </div>
    </div>`;
  }

  html += `</div></div>`; // close cs-body + callsheet
  return html;
}
