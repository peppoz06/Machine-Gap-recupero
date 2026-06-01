// -------------------------------------------------
// tts.js — Text-to-Speech for Agente 2 and Agente 1
// -------------------------------------------------

console.log("tts.js loading...");
// Lightweight TTS adapter — backend TTS provider + browser fallback
// Exposes: speakTurn(speaker, text) -> Promise that resolves when playback ends (or immediately if unsupported)

console.log('tts adapter loaded');

var TTS_STORAGE_KEY = 'machine-gap.tts.voices';
var TTS_PITCH_STORAGE_KEY = 'machine-gap.tts.pitches';
var TTS_RATE_STORAGE_KEY = 'machine-gap.tts.rates';
var TTS_REVERB_STORAGE_KEY = 'machine-gap.tts.reverbs';
var TTS_DISTORTION_STORAGE_KEY = 'machine-gap.tts.distortions';

var TTS_BACKEND_VOICE_OPTIONS = [
	{ label: 'Agente 2 (IT)', value: 'it-IT-Agente 2MultilingualNeural' },
	{ label: 'Elsa (IT)', value: 'it-IT-ElsaNeural' },
	{ label: 'Isabella (IT)', value: 'it-IT-IsabellaNeural' },
	{ label: 'Diego (IT)', value: 'it-IT-DiegoNeural' },
	{ label: 'Shelley (US browser)', value: 'browser:shelley' },
	{ label: 'Junior (US browser)', value: 'browser:junior' },
	{ label: 'Jenny', value: 'en-US-JennyNeural' },
	{ label: 'Aria', value: 'en-US-AriaNeural' },
	{ label: 'Ava', value: 'en-US-AvaNeural' },
	{ label: 'Brian', value: 'en-US-BrianNeural' },
	{ label: 'Guy', value: 'en-US-GuyNeural' },
	{ label: 'Emma', value: 'en-US-EmmaNeural' },
	{ label: 'Sonia', value: 'en-GB-SoniaNeural' },
	{ label: 'Ryan', value: 'en-GB-RyanNeural' },
	{ label: 'Libby', value: 'en-GB-LibbyNeural' },
	{ label: 'Maisie', value: 'en-GB-MaisieNeural' },
	{ label: 'Luke (South Africa)', value: 'en-ZA-LukeNeural' }
];

var TTS_SYSTEM_VOICES_CACHE = [];

var TTS_DEFAULT_VOICES = {
	'Agente 2': 'Libby (en-GB)',
	'Agente 1': 'Google UK English Female'
};

var TTS_DEFAULT_PITCHES = {
	'Agente 2': 0.2,
	'Agente 1': 0.4
};

var TTS_DEFAULT_RATES = {
    'Agente 2': 0.9,
    'Agente 1': 1.0
};

var TTS_DEFAULT_REVERBS = {
	'Agente 2': 0.6,
	'Agente 1': 0.5
};

var TTS_DEFAULT_DISTORTIONS = {
	'Agente 2': 0.35,
	'Agente 1': 0.5
};

var activeSpeechAudio = null;
var activeSpeechAudioContext = null;
var activeSpeechAudioSource = null;
var ttsCancelled = false;

window.stopCurrentSpeech = function() {
	ttsCancelled = true;
	try {
		if (window.speechSynthesis) {
			window.speechSynthesis.cancel();
		}
	} catch (e) {}

	if (activeSpeechAudio) {
		try {
			activeSpeechAudio.pause();
			activeSpeechAudio.src = '';
		} catch (e) {}
		activeSpeechAudio = null;
	}

	if (activeSpeechAudioSource) {
		try {
			activeSpeechAudioSource.stop(0);
		} catch (e) {}
		activeSpeechAudioSource = null;
	}

	if (activeSpeechAudioContext) {
		try {
			activeSpeechAudioContext.close();
		} catch (e) {}
		activeSpeechAudioContext = null;
	}
};

window.resetCurrentSpeech = function() {
	ttsCancelled = false;
};

var TTS_BROWSER_VOICE_ALIASES = {
	shelley: ['Shelley', 'Shelley (en-US)', 'en-US Shelley'],
	junior: ['Junior', 'Junior (en-US)', 'en-US Junior']
};

function isBrowserVoice(voice) {
	return typeof voice === 'string' && voice.indexOf('browser:') === 0;
}

function getBrowserVoiceKey(voice) {
	return isBrowserVoice(voice) ? voice.slice('browser:'.length) : '';
}

function getSystemSpeechVoices() {
	if (!window.speechSynthesis || typeof window.speechSynthesis.getVoices !== 'function') {
		return [];
	}

	var voices = window.speechSynthesis.getVoices() || [];
	var mapped = voices.map(function(voice) {
		var labelSuffix = voice.default ? ' [system default]' : '';
		return {
			label: voice.name + ' (' + voice.lang + ')' + labelSuffix,
			value: 'browser:' + voice.name,
			name: voice.name,
			lang: voice.lang,
			isDefault: !!voice.default,
			localService: !!voice.localService
		};
	});

	TTS_SYSTEM_VOICES_CACHE = mapped;
	return mapped;
}

function getSystemDefaultVoiceValue() {
	var voices = TTS_SYSTEM_VOICES_CACHE.length ? TTS_SYSTEM_VOICES_CACHE : getSystemSpeechVoices();
	if (!voices.length) return '';

	var systemDefault = voices.find(function(v) { return v.isDefault; });
	if (systemDefault) return systemDefault.value;

	var firstLocal = voices.find(function(v) { return v.localService; });
	if (firstLocal) return firstLocal.value;

	return voices[0].value;
}

function getAvailableVoiceOptions() {
	var systemVoices = getSystemSpeechVoices();
	var unique = {};
	var all = [];

	systemVoices.forEach(function(option) {
		if (unique[option.value]) return;
		unique[option.value] = true;
		all.push(option);
	});

	TTS_BACKEND_VOICE_OPTIONS.forEach(function(option) {
		if (unique[option.value]) return;
		unique[option.value] = true;
		all.push(option);
	});

	return all;
}

function resolveSpeechSynthesisVoice(voices, preferred) {
	if (!voices || !voices.length) return null;
	if (!preferred) return null;

	var browserKey = getBrowserVoiceKey(preferred);
	var normalized = browserKey || preferred;
	var aliases = TTS_BROWSER_VOICE_ALIASES[normalized.toLowerCase()] || [normalized];
	for (var i = 0; i < aliases.length; i += 1) {
		var alias = aliases[i].toLowerCase();
		var exact = voices.find(function(v) { return v.name && v.name.toLowerCase() === alias; });
		if (exact) return exact;
		var partial = voices.find(function(v) { return v.name && v.name.toLowerCase().includes(alias); });
		if (partial) return partial;
	}

	return null;
}

function loadVoicePreferences() {
	try {
		var raw = window.localStorage.getItem(TTS_STORAGE_KEY);
		return raw ? JSON.parse(raw) : {};
	} catch (e) {
		return {};
	}
}

function saveVoicePreferences(prefs) {
	try {
		window.localStorage.setItem(TTS_STORAGE_KEY, JSON.stringify(prefs || {}));
	} catch (e) { /* ignore */ }
}

function loadPitchPreferences() {
	try {
		var raw = window.localStorage.getItem(TTS_PITCH_STORAGE_KEY);
		return raw ? JSON.parse(raw) : {};
	} catch (e) {
		return {};
	}
}

function savePitchPreferences(prefs) {
	try {
		window.localStorage.setItem(TTS_PITCH_STORAGE_KEY, JSON.stringify(prefs || {}));
	} catch (e) { /* ignore */ }
}

function loadRatePreferences() {
	try {
		var raw = window.localStorage.getItem(TTS_RATE_STORAGE_KEY);
		return raw ? JSON.parse(raw) : {};
	} catch (e) {
		return {};
	}
}

function saveRatePreferences(prefs) {
	try {
		window.localStorage.setItem(TTS_RATE_STORAGE_KEY, JSON.stringify(prefs || {}));
	} catch (e) { /* ignore */ }
}

function loadReverbPreferences() {
	try {
		var raw = window.localStorage.getItem(TTS_REVERB_STORAGE_KEY);
		return raw ? JSON.parse(raw) : {};
	} catch (e) { return {}; }
}

function saveReverbPreferences(prefs) {
	try { window.localStorage.setItem(TTS_REVERB_STORAGE_KEY, JSON.stringify(prefs || {})); } catch (e) {}
}

function loadDistortionPreferences() {
	try {
		var raw = window.localStorage.getItem(TTS_DISTORTION_STORAGE_KEY);
		return raw ? JSON.parse(raw) : {};
	} catch (e) { return {}; }
}

function saveDistortionPreferences(prefs) {
	try { window.localStorage.setItem(TTS_DISTORTION_STORAGE_KEY, JSON.stringify(prefs || {})); } catch (e) {}
}

function getSelectedVoice(speaker) {
	var prefs = loadVoicePreferences();
	return prefs[speaker] || getSystemDefaultVoiceValue() || TTS_DEFAULT_VOICES[speaker] || 'en-US-JennyNeural';
}

function setSelectedVoice(speaker, voice) {
	var prefs = loadVoicePreferences();
	prefs[speaker] = voice;
	saveVoicePreferences(prefs);
}

function clampPitchValue(value) {
	var numeric = Number(value);
	if (!isFinite(numeric)) numeric = 1;
	return Math.max(0.5, Math.min(1.5, numeric));
}

function getSelectedPitch(speaker) {
	var prefs = loadPitchPreferences();
	return clampPitchValue(prefs[speaker] || TTS_DEFAULT_PITCHES[speaker] || 1);
}

function setSelectedPitch(speaker, pitch) {
	var prefs = loadPitchPreferences();
	prefs[speaker] = clampPitchValue(pitch);
	savePitchPreferences(prefs);
}

function clampRateValue(value) {
	var numeric = Number(value);
	if (!isFinite(numeric)) numeric = 1;
	return Math.max(0.5, Math.min(2.0, numeric));
}

function clampReverbValue(value) {
	var numeric = Number(value);
	if (!isFinite(numeric)) numeric = 0;
	return Math.max(0, Math.min(1, numeric));
}

function clampDistortionValue(value) {
	var numeric = Number(value);
	if (!isFinite(numeric)) numeric = 0;
	return Math.max(0, Math.min(1, numeric));
}

function getSelectedRate(speaker) {
	var prefs = loadRatePreferences();
	return clampRateValue(prefs[speaker] || TTS_DEFAULT_RATES[speaker] || 1);
}

function setSelectedRate(speaker, rate) {
	var prefs = loadRatePreferences();
	prefs[speaker] = clampRateValue(rate);
	saveRatePreferences(prefs);
}

function getSelectedReverb(speaker) {
	var prefs = loadReverbPreferences();
	return clampReverbValue(prefs[speaker] || TTS_DEFAULT_REVERBS[speaker] || 0);
}

function setSelectedReverb(speaker, reverb) {
	var prefs = loadReverbPreferences();
	prefs[speaker] = clampReverbValue(reverb);
	saveReverbPreferences(prefs);
}

function getSelectedDistortion(speaker) {
	var prefs = loadDistortionPreferences();
	return clampDistortionValue(prefs[speaker] || TTS_DEFAULT_DISTORTIONS[speaker] || 0);
}

function setSelectedDistortion(speaker, distortion) {
	var prefs = loadDistortionPreferences();
	prefs[speaker] = clampDistortionValue(distortion);
	saveDistortionPreferences(prefs);
}

function getSpeakerRateInput(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'rate-select-giuseppe' : 'rate-select-martina');
}

function getSpeakerRateValue(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'rate-value-giuseppe' : 'rate-value-martina');
}

function updateRateDisplay(speaker, rate) {
	var valueEl = getSpeakerRateValue(speaker);
	if (valueEl) valueEl.textContent = clampRateValue(rate).toFixed(2);
}

function getSpeakerSelect(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'voice-select-giuseppe' : 'voice-select-martina');
}

function getSpeakerPitchInput(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'pitch-select-giuseppe' : 'pitch-select-martina');
}

function getSpeakerPitchValue(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'pitch-value-giuseppe' : 'pitch-value-martina');
}

function updatePitchDisplay(speaker, pitch) {
	var valueEl = getSpeakerPitchValue(speaker);
	if (valueEl) valueEl.textContent = clampPitchValue(pitch).toFixed(2);
}

function getSpeakerReverbInput(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'reverb-select-giuseppe' : 'reverb-select-martina');
}

function getSpeakerReverbValue(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'reverb-value-giuseppe' : 'reverb-value-martina');
}

function updateReverbDisplay(speaker, reverb) {
	var valueEl = getSpeakerReverbValue(speaker);
	if (valueEl) valueEl.textContent = clampReverbValue(reverb).toFixed(2);
}

function getSpeakerDistortionInput(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'distortion-select-giuseppe' : 'distortion-select-martina');
}

function getSpeakerDistortionValue(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'distortion-value-giuseppe' : 'distortion-value-martina');
}

function updateDistortionDisplay(speaker, distortion) {
	var valueEl = getSpeakerDistortionValue(speaker);
	if (valueEl) valueEl.textContent = clampDistortionValue(distortion).toFixed(2);
}

function populateVoiceSelects() {
	['Agente 2', 'Agente 1'].forEach(function(speaker) {
		var select = getSpeakerSelect(speaker);
		if (!select) return;

		select.innerHTML = '';
		var availableOptions = getAvailableVoiceOptions();
		availableOptions.forEach(function(option) {
			var el = document.createElement('option');
			el.value = option.value;
			el.textContent = option.label;
			select.appendChild(el);
		});

		var selected = getSelectedVoice(speaker);
		var hasSelected = availableOptions.some(function(option) { return option.value === selected; });
		if (!hasSelected) {
			selected = getSystemDefaultVoiceValue() || TTS_DEFAULT_VOICES[speaker] || 'en-US-JennyNeural';
			setSelectedVoice(speaker, selected);
		}

		select.value = selected;
		if (select.dataset.ttsPopulated !== '1') {
			select.addEventListener('change', function() {
				setSelectedVoice(speaker, select.value);
				console.log('TTS voice updated for ' + speaker + ': ' + select.value);
			});
		}

		select.dataset.ttsPopulated = '1';
	});
}

function initSystemVoicesWatcher() {
	if (!window.speechSynthesis || typeof window.speechSynthesis.addEventListener !== 'function') return;
	if (window.speechSynthesis.__machineGapVoicesWatcherAttached) return;

	window.speechSynthesis.addEventListener('voiceschanged', function() {
		populateVoiceSelects();
	});

	window.speechSynthesis.__machineGapVoicesWatcherAttached = true;
}

function populatePitchControls() {
	['Agente 2', 'Agente 1'].forEach(function(speaker) {
		var input = getSpeakerPitchInput(speaker);
		if (!input || input.dataset.ttsPopulated === '1') return;

		input.value = String(getSelectedPitch(speaker));
		updatePitchDisplay(speaker, input.value);
		input.addEventListener('input', function() {
			setSelectedPitch(speaker, input.value);
			updatePitchDisplay(speaker, input.value);
			console.log('TTS pitch updated for ' + speaker + ': ' + input.value);
		});

		input.dataset.ttsPopulated = '1';
	});
}

function populateReverbControls() {
	['Agente 2', 'Agente 1'].forEach(function(speaker) {
		var input = getSpeakerReverbInput(speaker);
		if (!input || input.dataset.ttsPopulated === '1') return;

		input.value = String(getSelectedReverb(speaker));
		updateReverbDisplay(speaker, input.value);
		input.addEventListener('input', function() {
			setSelectedReverb(speaker, input.value);
			updateReverbDisplay(speaker, input.value);
			console.log('TTS reverb updated for ' + speaker + ': ' + input.value);
		});

		input.dataset.ttsPopulated = '1';
	});
}

function populateDistortionControls() {
	['Agente 2', 'Agente 1'].forEach(function(speaker) {
		var input = getSpeakerDistortionInput(speaker);
		if (!input || input.dataset.ttsPopulated === '1') return;

		input.value = String(getSelectedDistortion(speaker));
		updateDistortionDisplay(speaker, input.value);
		input.addEventListener('input', function() {
			setSelectedDistortion(speaker, input.value);
			updateDistortionDisplay(speaker, input.value);
			console.log('TTS distortion updated for ' + speaker + ': ' + input.value);
		});

		input.dataset.ttsPopulated = '1';
	});
}

function populateRateControls() {
	['Agente 2', 'Agente 1'].forEach(function(speaker) {
		var input = getSpeakerRateInput(speaker);
		if (!input || input.dataset.ttsPopulated === '1') return;

		input.value = String(getSelectedRate(speaker));
		updateRateDisplay(speaker, input.value);
		input.addEventListener('input', function() {
			setSelectedRate(speaker, input.value);
			updateRateDisplay(speaker, input.value);
			console.log('TTS rate updated for ' + speaker + ': ' + input.value);
		});

		input.dataset.ttsPopulated = '1';
	});
}

function getSpeakerPreviewButton(speaker) {
	return document.getElementById(speaker === 'Agente 2' ? 'preview-voice-giuseppe' : 'preview-voice-martina');
}

function initVoicePreviewButtons() {
	['Agente 2', 'Agente 1'].forEach(function(speaker) {
		var button = getSpeakerPreviewButton(speaker);
		if (!button || button.dataset.ttsPopulated === '1') return;

		button.addEventListener('click', function() {
			if (button.disabled) return;
			button.disabled = true;
			button.textContent = 'Playing...';

			window.speakTurn(speaker, 'hello').then(function() {
				button.disabled = false;
				button.textContent = 'Preview hello';
			}).catch(function() {
				button.disabled = false;
				button.textContent = 'Preview hello';
			});
		});

		button.dataset.ttsPopulated = '1';
	});
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', function() {
		initSystemVoicesWatcher();
		populateVoiceSelects();
		populatePitchControls();
		populateRateControls();
		populateReverbControls();
		populateDistortionControls();
		initVoicePreviewButtons();
	});
} else {
	initSystemVoicesWatcher();
	populateVoiceSelects();
	populatePitchControls();
	populateRateControls();
	populateReverbControls();
	populateDistortionControls();
	initVoicePreviewButtons();
}

// Try to request backend synthesis for the selected voice.
function requestBackendTTS(text, voice, pitch, rate, reverb, distortion) {
	return new Promise(function(resolve, reject) {
		if (ttsCancelled) {
			return resolve('cancelled');
		}

		try {
			fetch('http://127.0.0.1:8000/tts', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ text: text, voice: voice, pitch: pitch, rate: rate, reverb: reverb, distortion: distortion })
			}).then(function(response) {
				if (ttsCancelled) {
					return resolve('cancelled');
				}

				if (!response.ok) {
					throw new Error('tts-http-' + response.status);
				}
				return response.blob();
				}).then(function(blob) {
					if (ttsCancelled) {
						return resolve('cancelled');
					}

					// play via WebAudio with effects if available
					try {
						playAudioWithEffects(blob, reverb, distortion, rate).then(function() { resolve('ended'); }).catch(function(err) { throw err; });
					} catch (e) {
						// fallback to simple audio element
						var audio = new Audio(URL.createObjectURL(blob));
						activeSpeechAudio = audio;
						audio.onended = function() { URL.revokeObjectURL(audio.src); resolve('ended'); };
						audio.onerror = function() { URL.revokeObjectURL(audio.src); reject(new Error('audio-error')); };
						var playResult = audio.play();
						if (playResult && typeof playResult.then === 'function') playResult.catch(function(err) { reject(err); });
					}
				}).catch(function(err) {
				reject(err);
			});
		} catch (e) {
			reject(e);
		}
	});
}

// WebAudio playback with simple reverb (convolver impulse) and distortion (waveshaper)
function playAudioWithEffects(blob, reverb, distortion, rate) {
	return new Promise(function(resolve, reject) {
		var AudioCtx = window.AudioContext || window.webkitAudioContext;
		if (!AudioCtx) return reject(new Error('no-audio-context'));
		var reader = new FileReader();
		reader.onload = function() {
			try {
				var ctx = new AudioCtx();
				activeSpeechAudioContext = ctx;
				ctx.decodeAudioData(reader.result, function(buffer) {
					if (ttsCancelled) {
						try { ctx.close(); } catch (e) {}
						resolve('cancelled');
						return;
					}

					var src = ctx.createBufferSource();
					activeSpeechAudioSource = src;
					src.buffer = buffer;
					src.playbackRate.value = Number(rate) || 1;

					var dryGain = ctx.createGain();
					dryGain.gain.value = 1 - clampReverbValue(reverb);
					var wetGain = ctx.createGain();
					wetGain.gain.value = clampReverbValue(reverb);

					var distNode = ctx.createWaveShaper();
					var amount = clampDistortionValue(distortion);
					distNode.curve = makeDistortionCurve(amount * 400);
					distNode.oversample = '4x';

					var convolver = ctx.createConvolver();
					convolver.buffer = createReverbImpulse(ctx, clampReverbValue(reverb));

					// routing: src -> dryGain -> dest
					//          src -> dist -> convolver -> wetGain -> dest
					src.connect(dryGain);
					dryGain.connect(ctx.destination);

					src.connect(distNode);
					distNode.connect(convolver);
					convolver.connect(wetGain);
					wetGain.connect(ctx.destination);

					src.onended = function() {
						activeSpeechAudioSource = null;
						activeSpeechAudioContext = null;
						try { ctx.close(); } catch (e) {}
						resolve('ended');
					};
					src.start(0);
				}, function(err) { reject(err); });
			} catch (err) { reject(err); }
		};
		reader.onerror = function(e) { reject(e); };
		reader.readAsArrayBuffer(blob);
	});
}

function makeDistortionCurve(amount) {
	var k = typeof amount === 'number' ? amount : 50,
		n_samples = 44100,
		curve = new Float32Array(n_samples),
		deg = Math.PI / 180,
		i = 0;
	for (; i < n_samples; ++i) {
		var x = i * 2 / n_samples - 1;
		curve[i] = (3 + k) * x * 20 * deg / (Math.PI + k * Math.abs(x));
	}
	return curve;
}

function createReverbImpulse(ctx, reverb) {
	var rate = ctx.sampleRate;
	var length = Math.floor(rate * (0.2 + reverb * 3.0)); // 0.2s to ~3.2s
	var impulse = ctx.createBuffer(2, length, rate);
	for (var ch = 0; ch < 2; ch++) {
		var channel = impulse.getChannelData(ch);
		for (var i = 0; i < length; i++) {
			// decaying noise
			channel[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.0 + reverb * 5.0) * 0.5;
		}
	}
	return impulse;
}

function speakViaSpeechSynthesis(text, speaker) {
	return new Promise(function(resolve) {
		if (ttsCancelled) return resolve('cancelled');
		if (!window.speechSynthesis) return resolve('no-speech-api');
		var utter = new SpeechSynthesisUtterance(text);
		utter.lang = 'en-US';
		utter.pitch = getSelectedPitch(speaker);
		utter.rate = getSelectedRate(speaker);
		var pref = getSelectedVoice(speaker);
		var voices = window.speechSynthesis.getVoices() || [];
		if (voices.length) {
			var match = resolveSpeechSynthesisVoice(voices, pref) || voices.find(function(v) { return v.name === pref; }) || voices.find(function(v) { return v.name && v.name.toLowerCase().includes(pref.toLowerCase()); });
			if (match) utter.voice = match;
		}
		utter.onend = function() { resolve('ended'); };
		utter.onerror = function() { resolve('error'); };
		if (ttsCancelled) {
			resolve('cancelled');
			return;
		}
		try { window.speechSynthesis.speak(utter); }
		catch (e) { resolve('error'); }
	});
}

// Public function: speakTurn
window.speakTurn = function(speaker, text) {
	return new Promise(function(resolve) {
		if (ttsCancelled) return resolve('cancelled');
		if (!text || text.trim().length === 0) return resolve();
		var preferred = getSelectedVoice(speaker);
		var preferredPitch = getSelectedPitch(speaker);
		var preferredRate = getSelectedRate(speaker);
		var preferredReverb = getSelectedReverb(speaker);
		var preferredDistortion = getSelectedDistortion(speaker);
		if (isBrowserVoice(preferred)) {
			speakViaSpeechSynthesis(text, speaker).then(function() {
				resolve();
			}).catch(function() { resolve(); });
			return;
		}
		// Try backend provider first
		requestBackendTTS(text, preferred, preferredPitch, preferredRate, preferredReverb, preferredDistortion).then(function() {
			console.log('TTS: backend handled playback with voice ' + preferred);
			resolve();
		}).catch(function() {
			// Fallback to SpeechSynthesis
			speakViaSpeechSynthesis(text, speaker).then(function() {
				resolve();
			}).catch(function() { resolve(); });
		});
	});
};

console.log('tts adapter ready');

