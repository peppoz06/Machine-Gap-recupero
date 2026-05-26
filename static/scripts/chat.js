// -------------------------------------------------
// chat.js — Functions to display messages
// -------------------------------------------------

console.log("chat.js loading...");

// Global dialogue queue state
var dialogueQueue = [];
var currentDialogueIndex = 0;
var isProcessingDialogue = false;

// Process dialogue queue sequentially: show text → play TTS → wait for finish → next
function processDialogueQueue(turns, metricsObj, container, metricsContainer) {
  console.log("🟢 processDialogueQueue started with " + turns.length + " turns");
  
  if (turns.length === 0) {
    console.log("Queue empty - rendering metrics");
    renderMetrics(metricsObj, metricsContainer);
    return;
  }
  
  isProcessingDialogue = true;
  dialogueQueue = turns;
  currentDialogueIndex = 0;
  
  // Process first turn
  processNextTurn(container, metricsContainer, metricsObj);
}

// Process next turn in the dialogue queue
function processNextTurn(container, metricsContainer, metricsObj) {
  console.log("🟡 processNextTurn: index=" + currentDialogueIndex + ", total=" + dialogueQueue.length);
  
  if (currentDialogueIndex >= dialogueQueue.length) {
    console.log("✓ All turns processed");
    isProcessingDialogue = false;
    renderMetrics(metricsObj, metricsContainer);
    return;
  }
  
  var turn = dialogueQueue[currentDialogueIndex];
  currentDialogueIndex++;
  
  console.log("📍 Rendering turn " + currentDialogueIndex + ": " + turn.speaker);
  
  // 1. Create and show the text message
  var div = document.createElement("div");
  div.className = "msg msg-assistant";
  // Create message container with a content span we will reveal progressively
  div.innerHTML = "<strong>" + turn.speaker + ":</strong> <span class=\"msg-content\"></span>";
  div.style.opacity = "1";  // Always visible
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;

  var contentSpan = div.querySelector('.msg-content');

  console.log("✓ Text container created for " + turn.speaker);

  // 2. Typewriter effect + progressive TTS
  startTypewriterWithTTS(turn.speaker, turn.text, contentSpan, function() {
    console.log("✓ Turn complete (typing + audio) for " + turn.speaker);
    // Small delay before processing next turn
    setTimeout(function() {
      processNextTurn(container, metricsContainer, metricsObj);
    }, 200);
  });
}

// Queue a turn for TTS and execute callback when finished
function queueTurnWithCallback(speaker, text, onComplete) {
  console.log("🔵 queueTurnWithCallback: " + speaker);
  
  // If TTS disabled, immediately move to next turn
  if (!ttsEnabled) {
    console.log("TTS disabled - skipping audio for " + speaker);
    onComplete();
    return;
  }
  
  if (!text || text.trim().length === 0) {
    console.warn("⚠️  Empty text for " + speaker);
    onComplete();
    return;
  }
  
  var synth = window.speechSynthesis;
  if (!synth) {
    console.error("❌ speechSynthesis not available");
    onComplete();
    return;
  }
  
  var utterance = new SpeechSynthesisUtterance(text);
  
  // Get configuration for this speaker
  var config = voiceConfig[speaker] || voiceConfig["Giuseppe"];
  
  // Apply voice settings
  utterance.rate = config.rate;
  utterance.pitch = config.pitch;
  utterance.volume = config.volume;
  utterance.lang = "en-US";
  
  // Try to find a suitable voice
  var voices = synth.getVoices();
  if (voices.length > 0) {
    var selectedVoice = null;
    
    if (speaker === "Martina") {
      // Look for female voice
      selectedVoice = voices.find(function(v) { 
        return v.name.toLowerCase().includes("female"); 
      }) ||
      voices.find(function(v) { 
        return v.name.toLowerCase().includes("woman"); 
      }) ||
      voices.find(function(v) { 
        return v.name.toLowerCase().includes("samantha"); 
      }) ||
      voices.find(function(v) { 
        return v.name.toLowerCase().includes("victoria"); 
      }) ||
      (voices.length > 1 ? voices[1] : voices[0]);
    } else {
      // Look for male voice for Giuseppe
      selectedVoice = voices.find(function(v) { 
        return v.name.toLowerCase().includes("arthur"); 
      }) ||
      voices.find(function(v) { 
        return v.name.toLowerCase().includes("alex"); 
      }) ||
      voices.find(function(v) { 
        return v.name.toLowerCase().includes("rocko"); 
      }) ||
      voices.find(function(v) { 
        return v.name.toLowerCase().includes("male"); 
      }) ||
      voices.find(function(v) { 
        return v.name.toLowerCase().includes("daniel"); 
      }) ||
      voices[0];
    }
    
    if (selectedVoice) {
      utterance.voice = selectedVoice;
      console.log("🎙️  " + speaker + " using voice: " + selectedVoice.name);
    }
  }
  
  // When speech finishes, trigger callback and process next
  utterance.onend = function() {
    console.log("✓ Speech finished for " + speaker);
    onComplete();
  };
  
  utterance.onerror = function(event) {
    console.error("❌ Speech error for " + speaker + ": " + event.error);
    onComplete();
  };
  
  utterance.onstart = function() {
    console.log("🔊 Speech started for " + speaker);
  };
  
  // Speak
  console.log("🔊 Speaking for " + speaker + ": " + text.substring(0, 50) + "...");
  try {
    synth.speak(utterance);
  } catch (e) {
    console.error("❌ Error speaking: " + e.message);
    onComplete();
  }
}

// Typewriter effect that streams TTS progressively as text appears
function startTypewriterWithTTS(speaker, fullText, contentSpan, onComplete) {
  // If no text, complete immediately
  if (!fullText || fullText.trim().length === 0) {
    contentSpan.textContent = "";
    onComplete();
    return;
  }

  // If TTS not available or disabled, just run a plain typewriter then complete
  if (!ttsEnabled || !window.speechSynthesis) {
    runTypewriter(fullText, contentSpan, 12, onComplete);
    return;
  }

  var synth = window.speechSynthesis;
  var voices = synth.getVoices() || [];

  // Choose voice config
  var config = voiceConfig[speaker] || voiceConfig["Giuseppe"] || {rate:1.0,pitch:1.0,volume:1.0};

  // Tunable policy for timing/sync between typewriter and TTS
  var chunkChars = 30; // chunk size for TTS utterances (smaller => more frequent, shorter utterances)
  var preloadSpeakAfter = 60; // initial reveal threshold before starting TTS

  // Reveal speed: increase this to slow the typewriter (ms per character)
  var typingInterval = 80; // ms per character (was 30) — slower to match voice

  var revealed = "";
  var speakBuffer = ""; // text waiting to be spoken
  var typedIndex = 0;
  var isSpeaking = false;

  // Helper to attempt speaking next buffer if any
  function trySpeakNext() {
    if (isSpeaking) return;
    if (!speakBuffer || speakBuffer.trim().length === 0) return;

    var chunk = speakBuffer;
    // trim chunk to chunkChars at sentence boundary if possible
    if (chunk.length > chunkChars) {
      // Prefer cutting at a sentence boundary (period) after chunkChars, then at last space before chunkChars,
      // otherwise just cut at chunkChars.
      var cut = chunk.indexOf('.', chunkChars);
      if (cut === -1 || cut > chunkChars + 60) {
        // find last space before chunkChars to avoid chopping words
        var lastSpace = chunk.lastIndexOf(' ', chunkChars);
        if (lastSpace > Math.floor(chunkChars/2)) {
          cut = lastSpace;
        } else {
          cut = chunkChars;
        }
      }
      chunk = chunk.slice(0, cut);
    }

    // remove the chunk from buffer
    speakBuffer = speakBuffer.slice(chunk.length).trimStart();

    var utter = new SpeechSynthesisUtterance(chunk);
    utter.rate = config.rate;
    utter.pitch = config.pitch;
    utter.volume = config.volume;
    utter.lang = 'en-US';
    // select voice heuristics
    if (voices.length > 0) {
      var selected = voices[0];
      if (speaker === 'Martina') {
        selected = voices.find(v=>/female|woman|samantha|victoria/i.test(v.name)) || selected;
      } else {
        selected = voices.find(v=>/male|alex|daniel|arthur/i.test(v.name)) || selected;
      }
      utter.voice = selected;
    }

    isSpeaking = true;
    utter.onend = function() {
      isSpeaking = false;
      // try to speak next chunk right away
      setTimeout(trySpeakNext, 30);
    };
    utter.onerror = function(e) {
      console.error('Speech error during streaming TTS:', e);
      isSpeaking = false;
      setTimeout(trySpeakNext, 30);
    };

    try {
      synth.speak(utter);
    } catch (e) {
      console.error('speak() failed:', e);
      isSpeaking = false;
    }
  }

  // run typewriter effect and feed speakBuffer as chars appear
  var stop = false;
  function step() {
    if (typedIndex >= fullText.length) {
      // done typing
      clearInterval(timer);
      // ensure remaining buffer is spoken
      var finishWait = setInterval(function() {
        if (!isSpeaking && (!speakBuffer || speakBuffer.length === 0)) {
          clearInterval(finishWait);
          // small delay then complete
          setTimeout(function(){ onComplete(); }, 80);
        } else {
          trySpeakNext();
        }
      }, 80);
      return;
    }

    // reveal next char
    revealed += fullText.charAt(typedIndex);
    typedIndex++;
    contentSpan.textContent = revealed;
    contentSpan.parentElement.parentElement.scrollTop = contentSpan.parentElement.parentElement.scrollHeight;

    // append to speakBuffer
    speakBuffer += fullText.charAt(typedIndex-1);

    // decide whether to trigger a speak
    if (speakBuffer.length >= chunkChars || (typedIndex >= preloadSpeakAfter && !isSpeaking)) {
      trySpeakNext();
    }
  }

  // fast initial reveal then steady pace
  var timer = setInterval(step, typingInterval);
}

// Render metrics in a structured way
function renderMetrics(metrics, container) {
  var div = document.createElement("div");
  div.className = "msg msg-assistant";
  div.style.marginTop = "1rem";
  div.style.borderTop = "1px solid #ccc";
  div.style.paddingTop = "1rem";
  div.innerHTML = `
    <strong>Resource Consumption</strong><br>
    Characters: ${metrics.chars}<br>
    Tokens: ${metrics.tokens}<br>
    Energy: ${metrics.energy.toFixed(6)} kWh
  `;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}
