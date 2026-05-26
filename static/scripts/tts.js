// -------------------------------------------------
// tts.js — Text-to-Speech for Giuseppe and Martina
// -------------------------------------------------

console.log("tts.js loading...");

// Global TTS state
var ttsEnabled = false;
var ttsQueue = [];
var ttsSpeaking = false;

// VS Code Speech bridge detection
// If the frontend is hosted inside a VS Code WebView and an extension listens for
// messages, we can route TTS requests to the extension which can use the
// VS Code Speech plugin to play system voices. We detect availability via
// acquireVsCodeApi() (standard webview API). If available we will prefer it.
var vscodeApi = null;
var useVsCodeSpeech = false;
try {
  if (typeof acquireVsCodeApi === 'function') {
    vscodeApi = acquireVsCodeApi();
    useVsCodeSpeech = true;
    console.log('🟢 VS Code WebView API detected — will prefer VS Code Speech when speaking');
  }
} catch (e) {
  // not in VS Code webview
}

// Voice configuration
var voiceConfig = {
  "Giuseppe": {
    rate: 0.95,     // Neutral rate
    pitch: 1.0,     // Neutral pitch
    volume: 1.0
    ,
    // Preferred voice identifier (try exact name or substring match)
    // Desired: en-US-AnaNeural
    voiceName: 'en-US-AnaNeural'
  },
  "Martina": {
    rate: 0.95,      // Neutral rate
    pitch: 1.0,    // Neutral pitch
    volume: 1.0
    ,
    // Preferred voice identifier (try exact name or substring match)
    // Desired: en-US-AvaNeural
    voiceName: 'en-US-AvaNeural'
  }
};

// Initialize TTS
function initTTS() {
  console.log("🟢 initTTS() called - initializing voice system");
  
  // Check browser support
  var synth = window.speechSynthesis;
  if (!synth) {
    console.error("❌ Text-to-Speech not supported in this browser");
    return false;
  }
  
  console.log("✓ Speech synthesis available");
  
  // Load voices
  function loadVoices() {
    var voices = synth.getVoices();
    console.log("✓ Available voices: " + voices.length);
    voices.forEach(function(v, i) {
      console.log("  [" + i + "] " + v.name + " (" + v.lang + ")");
    });
  }
  
  // Load voices on initialization
  loadVoices();
  
  // Some browsers load voices asynchronously
  synth.onvoiceschanged = loadVoices;
  
  // AUTO-ENABLE TTS immediately
  ttsEnabled = true;
  console.log("🔊 Voice system AUTO-ENABLED");
  
  // Try to find and update the button (if it exists)
  var toggleBtn = document.getElementById("voice-toggle");
  if (toggleBtn) {
    console.log("✓ Voice toggle button found - adding event listener");
    updateToggleButton();
    
    toggleBtn.addEventListener("click", function() {
      ttsEnabled = !ttsEnabled;
      updateToggleButton();
      if (!ttsEnabled) {
        window.speechSynthesis.cancel();
        ttsSpeaking = false;
        console.log("🔊 Voice disabled - clearing queue");
      } else {
        console.log("🔊 Voice re-enabled");
      }
    });
  } else {
    console.warn("⚠️  Voice toggle button not found (will still work without it)");
  }
  
  console.log("✓ TTS initialized successfully - voice is ENABLED");
  return true;
}

// Populate the voice select UI and persist choice to localStorage
function populateVoiceList() {
  var voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return;
  // populate generic select if present
  var select = document.getElementById('voice-select');
  var preferredName = '';
  if (select) {
    select.innerHTML = '<option value="">(auto - prefer neutral)</option>';
    voices.forEach(function(v) {
      var opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = v.name + ' — ' + v.lang + (v.default ? ' (default)' : '');
      select.appendChild(opt);
    });
    var saved = localStorage.getItem('preferredVoiceName') || '';
    if (saved) {
      select.value = saved;
      preferredName = saved;
    }
  }

  // If no generic select or no saved pref, auto-select Zarvox or Reed
  if (!preferredName) {
    var zarvox = voices.find(function(v) { return v.name && v.name.toLowerCase().includes('zarvox'); });
    var reed = voices.find(function(v) { return v.name && v.name.toLowerCase().includes('reed'); });
    if (zarvox) preferredName = zarvox.name;
    else if (reed) preferredName = reed.name;
    if (preferredName) {
      localStorage.setItem('preferredVoiceName', preferredName);
      window.selectedVoiceName = preferredName;
      console.log('Auto-selected preferred voice:', preferredName);
    }
  }

  if (select) {
    select.addEventListener('change', function(e) {
      var val = e.target.value || '';
      localStorage.setItem('preferredVoiceName', val);
      window.selectedVoiceName = val;
      console.log('Preferred voice set to', val || '(auto)');
    });
  }

  // Also populate per-speaker selects if present
  var gsel = document.getElementById('voice-select-giuseppe');
  var msel = document.getElementById('voice-select-martina');
  if (gsel && msel) {
    // clear
    gsel.innerHTML = '<option value="">(auto)</option>';
    msel.innerHTML = '<option value="">(auto)</option>';
    voices.forEach(function(v) {
      var o1 = document.createElement('option'); o1.value = v.name; o1.textContent = v.name + ' — ' + v.lang;
      var o2 = document.createElement('option'); o2.value = v.name; o2.textContent = v.name + ' — ' + v.lang;
      gsel.appendChild(o1); msel.appendChild(o2);
    });

    // load saved per-speaker prefs
    var gpref = localStorage.getItem('preferredVoice_Giuseppe') || '';
    var mpref = localStorage.getItem('preferredVoice_Martina') || '';
    // If no per-speaker pref saved, prefer the configured defaults (voiceConfig.voiceName)
    if (!gpref && voiceConfig.Giuseppe && voiceConfig.Giuseppe.voiceName) {
      gpref = voiceConfig.Giuseppe.voiceName;
    }
    if (!mpref && voiceConfig.Martina && voiceConfig.Martina.voiceName) {
      mpref = voiceConfig.Martina.voiceName;
    }
    // fallback: prefer Zarvox/Reed if no per-speaker pref
    if (!gpref) {
      var zarvox = voices.find(function(v) { return v.name && v.name.toLowerCase().includes('zarvox'); });
      var reed = voices.find(function(v) { return v.name && v.name.toLowerCase().includes('reed'); });
      gpref = (zarvox && zarvox.name) || (reed && reed.name) || '';
    }
    if (!mpref) {
      var zarvox2 = voices.find(function(v) { return v.name && v.name.toLowerCase().includes('zarvox'); });
      var reed2 = voices.find(function(v) { return v.name && v.name.toLowerCase().includes('reed'); });
      mpref = (zarvox2 && zarvox2.name) || (reed2 && reed2.name) || '';
    }
    // If the stored pref is a configured identifier (like en-US-AnaNeural), try to map it
    // to an actual available voice name (exact or substring). If mapping succeeds set select
    // to that voice name, otherwise store the identifier so selection code can match by substring later.
    if (gpref) {
      var gmatch = voices.find(function(v){ return v.name === gpref; }) || voices.find(function(v){ return v.name && v.name.toLowerCase().includes(gpref.toLowerCase()); });
      if (gmatch) { gsel.value = gmatch.name; localStorage.setItem('preferredVoice_Giuseppe', gmatch.name); }
      else { localStorage.setItem('preferredVoice_Giuseppe', gpref); }
    }
    if (mpref) {
      var mmatch = voices.find(function(v){ return v.name === mpref; }) || voices.find(function(v){ return v.name && v.name.toLowerCase().includes(mpref.toLowerCase()); });
      if (mmatch) { msel.value = mmatch.name; localStorage.setItem('preferredVoice_Martina', mmatch.name); }
      else { localStorage.setItem('preferredVoice_Martina', mpref); }
    }

    // Make per-speaker voices fixed and non-editable by the user.
    // If selects exist, disable them to prevent changes in the UI.
    try {
      gsel.disabled = true;
      msel.disabled = true;
      gsel.title = 'Voice fixed by application configuration';
      msel.title = 'Voice fixed by application configuration';
    } catch (e) { /* ignore if elements not fully available */ }

    // Do NOT attach change listeners for per-speaker selects; voices are fixed.
  }
}

// If browser loads voices asynchronously
if (window.speechSynthesis) {
  populateVoiceList();
  window.speechSynthesis.onvoiceschanged = populateVoiceList;
}

// Update toggle button appearance
function updateToggleButton() {
  var btn = document.getElementById("voice-toggle");
  if (!btn) return;
  
  if (ttsEnabled) {
    btn.textContent = "🔊 Disable Voice";
    btn.style.background = "#f0f0f0";
  } else {
    btn.textContent = "🔊 Enable Voice";
    btn.style.background = "#fff";
  }
}

// Queue a turn for TTS
function speakTurn(speaker, text, divElement) {
  console.log("🔵 speakTurn called: ttsEnabled=" + ttsEnabled + ", speaker=" + speaker);
  
  if (!ttsEnabled) {
    console.log("TTS disabled - not queuing speech");
    // If voice disabled, show text immediately
    if (divElement) divElement.style.opacity = "1";
    return;
  }
  
  if (!text || text.trim().length === 0) {
    console.warn("⚠️  Empty text - not queuing speech");
    return;
  }
  
  console.log("📢 Queuing speech for " + speaker + " (" + text.length + " chars)");
  ttsQueue.push({
    speaker: speaker,
    text: text,
    divElement: divElement  // Store the div element to reveal when speaking
  });
  
  console.log("Queue size: " + ttsQueue.length + ", Currently speaking: " + ttsSpeaking);
  
  // Process queue if not already speaking
  if (!ttsSpeaking) {
    console.log("Starting queue processing...");
    processQueue();
  }
}

// Process the TTS queue
function processQueue() {
  console.log("🟣 processQueue called - queue length: " + ttsQueue.length + ", speaking: " + ttsSpeaking);
  
  if (ttsQueue.length === 0) {
    ttsSpeaking = false;
    console.log("✓ Speech queue empty");
    return;
  }
  
  ttsSpeaking = true;
  var item = ttsQueue.shift();
  console.log("🟣 Processing item: " + item.speaker);
  
  var synth = window.speechSynthesis;
  if (!synth) {
    console.error("❌ speechSynthesis not available!");
    processQueue();
    return;
  }
  
  var utterance = new SpeechSynthesisUtterance(item.text);
  
  // Get configuration for this speaker
  var config = voiceConfig[item.speaker] || voiceConfig["Giuseppe"];
  
  // Apply voice settings
  utterance.rate = config.rate;
  utterance.pitch = config.pitch;
  utterance.volume = config.volume;
  utterance.lang = "en-US";
  
  // Try to find a suitable voice
  var voices = synth.getVoices();
  console.log("🟣 Processing speech for " + item.speaker + " - found " + voices.length + " voices");
  
    if (voices.length > 0) {
    // Try to select voice based on speaker gender
    // Prefer explicitly gender-neutral voices (some TTS providers tag these)
    var selectedVoice = voices.find(function(v) {
      var n = v.name.toLowerCase();
      return n.includes('neutral') || n.includes('nonbinary') || n.includes('gender neutral') || n.includes('androgyn');
    });

    // Prefer per-speaker configured voiceName (if present in voiceConfig)
    if (!selectedVoice) {
      try {
        var cfg = voiceConfig[item.speaker] || {};
        if (cfg.voiceName) {
          // exact match first
          var cfgMatch = voices.find(function(v){ return v.name === cfg.voiceName; }) || voices.find(function(v){ return v.name && v.name.toLowerCase().includes(cfg.voiceName.toLowerCase()); });
          if (cfgMatch) {
            selectedVoice = cfgMatch;
          }
        }
      } catch (e) { /* ignore */ }
    }

    // If not found, prefer voices with medium timbre (avoid obvious male/female markers)
    if (!selectedVoice) {
      selectedVoice = voices.find(function(v) {
        var n = v.name.toLowerCase();
        return n.includes('alex') || n.includes('aria') || n.includes('chorus') || n.includes('alloy') || n.includes('neutral');
      });
    }

    // Still not found: pick a voice whose lang matches and whose name is short (often usable)
    if (!selectedVoice) {
      selectedVoice = voices.find(function(v) {
        return v.lang && v.lang.toLowerCase().startsWith('en');
      }) || voices[0];
    }
    
    // prefer user-selected voice if present
    // per-speaker preference takes precedence
    // per-speaker voiceName in voiceConfig is authoritative (fixed).
    // Do NOT honor stored user preferences for per-speaker voices.

    if (selectedVoice) {
      utterance.voice = selectedVoice;
      console.log("🎙️  Speaking as " + item.speaker + " with voice: " + selectedVoice.name);
    } else {
      console.warn("⚠️  Could not find suitable voice for " + item.speaker);
    }
  } else {
    console.warn("⚠️  No voices available!");
  }

  // If running inside VS Code WebView and the extension supports speech, prefer it
  if (useVsCodeSpeech && vscodeApi) {
    // send a message to the extension to request TTS playback
    try {
      vscodeApi.postMessage({
        type: 'requestSpeech',
        speaker: item.speaker,
        text: item.text,
        lang: 'en-US',
        voicePreference: 'neutral',
        rate: config.rate,
        pitch: config.pitch,
        volume: config.volume
      });
      console.log('➡️ Sent speech request to VS Code extension for', item.speaker);
      // reveal text immediately when handed off
      if (item.divElement) item.divElement.style.opacity = '1';
      // proceed to next item after a small delay to avoid overlapping handoffs
      setTimeout(processQueue, 250);
      return; // do not call synth.speak locally
    } catch (e) {
      console.warn('⚠️ VS Code speech postMessage failed, falling back to browser TTS', e);
    }
  }
  
  // Handle end of speech
  utterance.onend = function() {
    console.log("✓ " + item.speaker + " finished speaking");
    // Process next item in queue after a short delay
    setTimeout(processQueue, 500);
  };
  
  utterance.onerror = function(event) {
    console.error("❌ Speech error for " + item.speaker + ": " + event.error);
    processQueue();
  };
  
  utterance.onstart = function() {
    console.log("🔊 Speech started for " + item.speaker);
    // Reveal the text when voice starts speaking
    if (item.divElement) {
      item.divElement.style.opacity = "1";
      console.log("✓ Text revealed for " + item.speaker);
    }
  };
  
  // Speak the utterance
  console.log("🔊 Speaking for " + item.speaker + ": " + item.text.substring(0, 50) + "...");
  try {
    synth.speak(utterance);
    console.log("🔊 synth.speak() called successfully");
  } catch (e) {
    console.error("❌ Error speaking: " + e.message);
    processQueue();
  }
}

// Make functions available globally
window.ttsEnabled = false; // Start disabled, will be enabled when dialogue starts
window.initTTS = initTTS;
window.speakTurn = speakTurn;
window.processQueue = processQueue;
window.updateToggleButton = updateToggleButton;

// Log that TTS module is loaded
console.log("✓ TTS module fully loaded and exported to window object");
console.log("  window.initTTS available:", typeof window.initTTS === 'function');
console.log("  window.speakTurn available:", typeof window.speakTurn === 'function');
console.log("  window.processQueue available:", typeof window.processQueue === 'function');
