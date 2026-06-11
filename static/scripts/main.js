// -------------------------------------------------
// main.js — Orchestrates the interaction pipeline
//
// Depends on: chat.js, api.js, logging.js
// (they must be loaded before this file)
// -------------------------------------------------

console.log("main.js loading...");

var form = document.getElementById("form");
var input = document.getElementById("input");
var stageInput = document.getElementById("stage-input");
var stageOutput = document.getElementById("stage-output");
var settingsToggle = document.getElementById("settings-toggle");
var settingsPanel = document.getElementById("settings-panel");
var conversationStage = document.querySelector("#stage-output .conversation-stage");
var landingCard = document.querySelector("#stage-input .landing-card");
var conversationBack = document.getElementById("conversation-back");
var dialogueDiv = document.getElementById("dialogue");
var metricsDiv = document.getElementById("metrics");
var firstMessageLoader = document.getElementById("first-message-loader");
var submitButton = form ? form.querySelector('button[type="submit"]') : null;
var isConversationRunning = false;
var activePromptController = null;


function showFirstMessageLoader() {
  if (!firstMessageLoader) {
    return;
  }

  firstMessageLoader.hidden = false;
  firstMessageLoader.classList.remove("is-hidden");
}

function hideFirstMessageLoader() {
  if (!firstMessageLoader) {
    return;
  }

  firstMessageLoader.classList.add("is-hidden");
  window.setTimeout(function () {
    if (firstMessageLoader.classList.contains("is-hidden")) {
      firstMessageLoader.hidden = true;
    }
  }, 450);
}

window.hideFirstMessageLoader = hideFirstMessageLoader;

function setSubmitButtonState(isStopState) {
  if (!submitButton) {
    return;
  }

  submitButton.textContent = isStopState ? "■" : "→";
  submitButton.classList.toggle("is-stop", !!isStopState);
  submitButton.setAttribute("aria-label", isStopState ? "Stop conversation" : "Submit prompt");
}

function startConversation() {
  isConversationRunning = true;
  setSubmitButtonState(true);
  if (typeof resetDialogueProcessing === "function") {
    resetDialogueProcessing();
  }
  if (typeof resetCurrentSpeech === "function") {
    resetCurrentSpeech();
  }
}

function finishConversation() {
  hideFirstMessageLoader();
  isConversationRunning = false;
  activePromptController = null;
  setSubmitButtonState(false);
}

function stopConversation() {
  hideFirstMessageLoader();
  if (activePromptController) {
    activePromptController.abort();
  }

  if (typeof stopDialogueProcessing === "function") {
    stopDialogueProcessing();
  }

  if (typeof stopCurrentSpeech === "function") {
    stopCurrentSpeech();
  }

  finishConversation();
}

function returnToInputPage() {
  stopConversation();

  if (landingCard && form && form.parentNode !== landingCard) {
    landingCard.appendChild(form);
  }

  stageOutput.style.display = "none";
  stageInput.style.display = "flex";
  form.style.display = "flex";
  if (dialogueDiv) {
    dialogueDiv.innerHTML = "";
  }
  if (metricsDiv) {
    metricsDiv.innerHTML = "";
  }
  if (input) {
    input.focus();
  }
}

console.log("DOM elements found:", {
  form: !!form,
  input: !!input,
  stageInput: !!stageInput,
  stageOutput: !!stageOutput,
  settingsToggle: !!settingsToggle,
  settingsPanel: !!settingsPanel,
  conversationStage: !!conversationStage,
  dialogueDiv: !!dialogueDiv,
  metricsDiv: !!metricsDiv,
  conversationBack: !!conversationBack
});

if (settingsToggle && settingsPanel) {
  settingsToggle.addEventListener("click", function () {
    var isHidden = settingsPanel.hasAttribute("hidden");
    if (isHidden) {
      settingsPanel.removeAttribute("hidden");
      settingsToggle.setAttribute("aria-expanded", "true");
    } else {
      settingsPanel.setAttribute("hidden", "");
      settingsToggle.setAttribute("aria-expanded", "false");
    }
  });
}


if (conversationBack) {
  conversationBack.addEventListener("click", returnToInputPage);
}

if (!form) {
  console.error("CRITICAL: #form element not found!");
} else {
  console.log("Form element found, adding event listener...");
  form.addEventListener("submit", function (event) {
    console.log("Form submitted!");
    // Prevent the page from reloading (default form behavior)
    event.preventDefault();

    if (isConversationRunning) {
      stopConversation();
      return;
    }

    var prompt = input.value.trim();

    // Do nothing if the input is empty
    if (!prompt) {
      logError("Prompt is empty");
      return;
    }

    console.log("Prompt value:", prompt);
    log("Prompt submitted: " + prompt.substring(0, 50) + "...");

    startConversation();
    activePromptController = new AbortController();

    // Hide input stage, show output stage
    if (conversationStage && form.parentNode !== conversationStage) {
      conversationStage.insertBefore(form, metricsDiv);
    }
    stageInput.style.display = "none";
    stageOutput.style.display = "flex";
    form.style.display = "flex";
    logClear(true); // Clear output stage logs
    
    // Text-to-speech removed: no initialization required
    console.log("Text-to-speech disabled: skipping initTTS()");

    // Clear previous output
    dialogueDiv.innerHTML = "";
    metricsDiv.innerHTML = "";
    showFirstMessageLoader();

    // Reset incremental dialogue queue state for a new request
    dialogueQueue = [];
    isProcessingDialogue = false;
    pendingMetrics = null;
    queueContainer = dialogueDiv;
    queueMetricsContainer = metricsDiv;

    // Use the streaming /stream_chat endpoint and enqueue each turn as soon as it arrives
    console.log("Calling sendPrompt for incremental streaming...");
    
    sendPrompt(
      prompt,
      function (turn) {
        hideFirstMessageLoader();
        enqueueDialogueTurn(turn, dialogueDiv, metricsDiv);
      },
      function (metricsObj) {
        setDialogueMetrics(metricsObj);
      },
      function (error) {
        if (error && error.name === "AbortError") {
          return;
        }

        hideFirstMessageLoader();
        console.error("onError callback received", error);
        logError("Request error: " + error.message, true);
        var errorDiv = document.createElement("div");
        errorDiv.className = "msg msg-assistant";
        errorDiv.textContent = "Error: " + error.message;
        dialogueDiv.appendChild(errorDiv);
        scrollDialogueToBottom(dialogueDiv);
      },
      { signal: activePromptController.signal }
    ).then(function() {
      finishConversation();
    }).catch(function(error) {
      if (error && error.name === "AbortError") {
        console.log("Conversation aborted by user");
      } else {
        console.error("sendPrompt rejected", error);
      }
      finishConversation();
    });
  });
}

// After metrics display, show dissolution message and reset after delay
function showDissolution() {
  var dissDiv = document.createElement("div");
  dissDiv.className = "msg msg-assistant";
  dissDiv.style.marginTop = "2rem";
  dissDiv.innerHTML = "<p>The conversation is closed.</p><p>Memory is erased. Meaning collapses.</p>";
  dialogueDiv.appendChild(dissDiv);
  scrollDialogueToBottom(dialogueDiv);
}
