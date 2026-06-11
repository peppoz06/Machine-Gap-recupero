"""
A simple Python server that connects a web page to Ollama.

It does two things:
  1. Serves the HTML/CSS/JS files (the frontend)
  2. Receives chat messages and forwards them to Ollama
"""

import json
import sys
import tempfile
import uuid
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi import HTTPException
from pydantic import BaseModel
import httpx
import threading
import random


# -------------------------------------------------
# Load settings from settings.json
# -------------------------------------------------
settings_file = Path("settings.json").read_text()
SETTINGS = json.loads(settings_file)

OLLAMA_MODEL = SETTINGS.get("ollama_model", "llama3.2:3b")
MODEL_SWITCH_EXCHANGE = SETTINGS.get("model_switch_exchange", 6)
MODEL_SWITCH_TARGET = SETTINGS.get("model_switch_target", "tinyllama:latest")

def select_model_for_exchange(exch: int, default_model: str) -> str:
    """Return the model name to use for the given exchange number.

    Uses the default_model for exchanges before MODEL_SWITCH_EXCHANGE,
    and MODEL_SWITCH_TARGET from MODEL_SWITCH_EXCHANGE onward.
    """
    try:
        if int(exch) >= int(MODEL_SWITCH_EXCHANGE):
            return MODEL_SWITCH_TARGET
    except Exception:
        pass
    return default_model
OLLAMA_URL = "http://localhost:11434/api/generate"


# Simple mustache-style template renderer for the settings templates.
import re


def render_template(template: str, ctx: dict) -> str:
    """Replace {{key}} placeholders in template with str(ctx[key])."""
    if not isinstance(template, str):
        return ""

    def _repl(m):
        key = m.group(1).strip()
        return str(ctx.get(key, m.group(0)))

    return re.sub(r"{{\s*([a-zA-Z0-9_]+)\s*}}", _repl, template)


def preprocess_agent_turn_template(template: str, is_first_turn: bool) -> str:
    """Return a version of the agent_turn_template tailored to whether this is the first turn.

    Small models sometimes echo conditional instruction headings like "If FIRST turn:" literally.
    To avoid that, remove lines that mention the opposite condition so the prompt contains only
    the concrete instruction relevant to the current exchange.
    """
    if not isinstance(template, str) or not template:
        return template

    out_lines = []
    for line in template.splitlines():
        stripped = line.strip()
        # remove the other-branch instruction lines
        if is_first_turn:
            # keep lines that instruct for FIRST turn, drop lines that start with '- If NOT first turn'
            if stripped.lower().startswith('- if not first turn'):
                continue
        else:
            # not first turn: drop lines that start with '- If FIRST turn'
            if stripped.lower().startswith('- if first turn'):
                continue
        out_lines.append(line)
    return "\n".join(out_lines)


def sanitize_user_input(s: str) -> str:
    """Remove meta prefixes that may cause models to echo labels (e.g. 'USER INPUT:')."""
    if not isinstance(s, str) or not s:
        return s
    # remove common meta prefixes (case-insensitive)
    s2 = re.sub(r'^(user input:|user:|input:)\s*', '', s, flags=re.IGNORECASE)
    # remove any literal occurrences of the template variable name 'user_input' or '{{user_input}}'
    s2 = re.sub(r"\{\{\s*user_input\s*\}\}", '', s2, flags=re.IGNORECASE)
    s2 = re.sub(r'\buser_input\b', '', s2, flags=re.IGNORECASE)
    # collapse multiple spaces and trim
    s2 = re.sub(r'\s{2,}', ' ', s2)
    return s2.strip()


def sanitize_model_response(text: str, speaker_name: str) -> str:
    """Clean up model outputs so they don't contain meta labels and use first-person when possible.

    This removes common prefixes like 'USER INPUT:', "Here's a concise response from ...:",
    and leading speaker labels. It also attempts a conservative replacement of the speaker's
    name with 'I' so responses read in first person.
    """
    if not isinstance(text, str) or not text:
        return text
    t = text.strip()
    # remove common meta prefixes at start
    t = re.sub(r'^(user input:|user:|input:)\s*', '', t, flags=re.IGNORECASE)
    # remove leading 'Here's a concise response from X:' variants
    t = re.sub(r"^here(?:'|\u2019)?s(?: a)?(?: concise)? response(?: from)?(?: me| from [A-Za-z]+)?:\s*", '', t, flags=re.IGNORECASE)
    # remove leading speaker labels like 'Agente 2:' or 'Agente 1:'
    t = re.sub(r'^(giuseppe|martina)\s*:\s*', '', t, flags=re.IGNORECASE)
    # remove any initial 'USER INPUT: ...' line
    t = re.sub(r'^(user input:).*?\n', '', t, flags=re.IGNORECASE)

    # If the speaker's name appears as 'Agente 2 says' at the start, remove it
    pattern = rf'^{re.escape(speaker_name)}\s+says[:\s]+' 
    t = re.sub(pattern, '', t, flags=re.IGNORECASE)
    # Remove any remaining leading attributions like 'Agente 2:' or 'Agente 1:' anywhere
    t = re.sub(r'\b(giuseppe|martina)\s*:\s*', '', t, flags=re.IGNORECASE)
    # Force first-person voice conservatively: if the speaker's proper name appears as a subject
    # at the very start, replace "{Name} ..." with "I ...". Avoid global blind replacements.
    start_name_pattern = rf'^{re.escape(speaker_name)}\b(\'s|\s+is|\s+was|\s+does|\s+will)?'
    try:
        t = re.sub(start_name_pattern, 'I', t, flags=re.IGNORECASE)
    except Exception:
        pass

    # Remove leading patterns like "Here's a new attempt:" or variants
    t = re.sub(r"^here(?:'|\u2019)?s(?: a)?(?: new| concise)? (?:attempt|response)(?: from [A-Za-z]+)?:\s*", '', t, flags=re.IGNORECASE)
    # remove leading quoted excerpts or leading stray punctuation
    t = re.sub(r'^["\'\u201C\u201D\s:]+', '', t)
    # strip any literal user_input mentions
    t = re.sub(r"\{\{\s*user_input\s*\}\}", '', t, flags=re.IGNORECASE)
    t = re.sub(r'\buser_input\b', '', t, flags=re.IGNORECASE)
    t = re.sub(r'\s{2,}', ' ', t)
    return t.strip()


def contains_repeated_ngram(candidate: str, prior_list: list, n: int = 4) -> bool:
    """Detect if candidate reuses any exact n-word sequence from any prior text.

    This is a conservative check: exact matches only. Returns True if any n-gram
    from candidate appears in any prior response.
    """
    if not candidate or not prior_list:
        return False
    cand_words = [w for w in re.findall(r"\w+", candidate.lower())]
    if len(cand_words) < n:
        return False
    cand_ngrams = set()
    for i in range(len(cand_words) - n + 1):
        cand_ngrams.add(' '.join(cand_words[i:i+n]))
    for prior in prior_list:
        if not prior:
            continue
        prior_norm = ' '.join(re.findall(r"\w+", prior.lower()))
        for ng in cand_ngrams:
            if ng in prior_norm:
                return True
    return False


# -------------------------------------------------
# Create the web application
# -------------------------------------------------
app = FastAPI()

# Toggle state to alternate which agent starts each new conversation.
# Uses a lock to be safe if multiple requests arrive concurrently.
last_started_giuseppe = None  # None = not set yet; afterwards True/False
last_started_lock = threading.Lock()

def toggle_giuseppe_start(default_setting: bool) -> bool:
    """Randomly choose who starts for each new conversation.
    Returns True if Agente 2 should start, False for Agente 1.
    The `default_setting` parameter is ignored to ensure truly random starts.
    """
    # random choice: True => Agente 2 starts, False => Agente 1 starts
    choice = random.choice([True, False])
    # store last choice for observational/debugging if needed
    global last_started_giuseppe
    with last_started_lock:
        last_started_giuseppe = choice
    return choice


# This defines the shape of the data we expect from the frontend
class ChatRequest(BaseModel):
    prompt: str


class TTSRequest(BaseModel):
    text: str
    voice: str = "en-US-BrianNeural"
    pitch: float = 1.0
    rate: float = 1.0
    reverb: float = 0.0
    distortion: float = 0.0


def pitch_to_edge_tts(pitch: float) -> str:
    try:
        numeric = float(pitch)
    except Exception:
        numeric = 1.0

    numeric = max(0.5, min(1.5, numeric))
    delta_hz = int(round((numeric - 1.0) * 100))
    sign = "+" if delta_hz >= 0 else ""
    return f"{sign}{delta_hz}Hz"


def rate_to_edge_tts(rate: float) -> str:
    try:
        numeric = float(rate)
    except Exception:
        numeric = 1.0

    numeric = max(0.5, min(2.0, numeric))
    delta_pct = int(round((numeric - 1.0) * 100))
    sign = "+" if delta_pct >= 0 else ""
    return f"{sign}{delta_pct}%"


# -------------------------------------------------
# The /chat endpoint — receives a prompt, streams
# the response back word by word
# -------------------------------------------------
@app.post("/chat")
async def chat(request: ChatRequest):
    """
    Orchestrate the full dialogue as defined in settings.json.

    Returns a JSON object with the list of turns and resource metrics.
    """

    print(f"[/chat] Request received with prompt: {request.prompt[:60]}...", file=sys.stderr)

    dialogue_cfg = SETTINGS.get("dialogue", {})
    agents_cfg = SETTINGS.get("agents", {})
    variables_cfg = SETTINGS.get("variables", {})
    runtime_defaults = variables_cfg.get("runtime_defaults", {})

    num_exchanges = int(dialogue_cfg.get("num_exchanges", 7))
    memory_schedule = dialogue_cfg.get("memory_schedule", {})

    # decide who starts for this entire conversation (may alternate between requests)
    giuseppe_starts = toggle_giuseppe_start(dialogue_cfg.get("giuseppe_starts", True))

    # storage for turns
    G = []  # Agente 2 turns (index 0 = G1)
    M = []  # Agente 1 turns

    I0 = request.prompt
    I0_present = True

    def materialize_memory(spec: str, g_list, m_list, i0_val, i0_avail) -> str:
        """Helper to materialize memory spec outside loop to avoid closure issues."""
        if not spec or not isinstance(spec, str):
            return ""
        parts = [p.strip() for p in spec.split("+")]
        pieces = []
        for p in parts:
            if p == "I0":
                pieces.append(i0_val if i0_avail else "")
            elif p.startswith("G"):
                try:
                    idx = int(p[1:]) - 1
                    pieces.append(g_list[idx] if idx < len(g_list) else "")
                except Exception:
                    pieces.append("")
            elif p.startswith("M"):
                try:
                    idx = int(p[1:]) - 1
                    pieces.append(m_list[idx] if idx < len(m_list) else "")
                except Exception:
                    pieces.append("")
            else:
                # unknown token — include as literal
                pieces.append(p)
        # join non-empty pieces with ' | ' for clarity
        return " \n---\n ".join([s for s in pieces if s])

    def format_prior_responses(g_list, m_list, is_giuseppe: bool) -> str:
        """Format prior responses by the current speaker to prevent repetition."""
        prior_list = g_list if is_giuseppe else m_list
        if not prior_list:
            return ""
        prior_str = "\n".join([f"- {text}" for text in prior_list])
        return f"Your prior responses (DO NOT repeat these exact phrases or ideas):\n{prior_str}"

    from difflib import SequenceMatcher

    def is_too_similar(response: str, prior_list: list, threshold: float = 0.7) -> bool:
        """Robust similarity check combining token Jaccard, SequenceMatcher ratio, and substring checks.

        Returns True if any metric exceeds the threshold.
        """
        if not prior_list or not response:
            return False
        r = response.lower().strip()
        r_words = set(r.split())
        for prior in prior_list:
            p = (prior or "").lower().strip()
            if not p:
                continue
            p_words = set(p.split())
            # Jaccard-like overlap
            if r_words and p_words:
                jaccard = len(r_words & p_words) / max(len(r_words), len(p_words))
                if jaccard > threshold:
                    return True
            # Sequence similarity
            seq = SequenceMatcher(None, r, p).ratio()
            if seq > threshold:
                return True
            # Substring containment (long substrings)
            if len(r) > 20 and r in p:
                return True
            if len(p) > 20 and p in r:
                return True
        return False

    def enforce_character_limit(text: str, max_chars: int = 200) -> str:
        """Trim response to max_chars if it exceeds the limit. Cut at sentence boundary if possible."""
        if len(text) <= max_chars:
            return text
        # Try to find a sentence boundary (period, question mark, exclamation) within the limit
        trimmed = text[:max_chars]
        for char in ['.', '?', '!']:
            last_idx = trimmed.rfind(char)
            if last_idx > 0:
                return trimmed[:last_idx + 1]
        # If no sentence boundary, just trim to max_chars
        return trimmed.rstrip()

    async with httpx.AsyncClient(timeout=60.0) as client:

        # helper to call Ollama and collect full text for a single turn
        async def call_ollama_for(prompt_text: str, model_override: str | None = None) -> str:
            """Use streaming to call Ollama and return the accumulated text.

            If model_override is provided, use that model for this call; otherwise use OLLAMA_MODEL.
            """
            # Use streaming to be robust, but accumulate full text
            text_acc = ""
            max_tokens = int(runtime_defaults.get("max_tokens_per_reply", 40))
            model_to_use = model_override or OLLAMA_MODEL
            try:
                async with client.stream("POST", OLLAMA_URL, json={
                    "model": model_to_use,
                    "prompt": prompt_text,
                    "num_predict": max_tokens,
                    "temperature": 0.7,
                    "top_k": 40,
                    "top_p": 0.9
                }) as resp:
                    async for line in resp.aiter_lines():
                        if not line:
                            continue
                        try:
                            data = json.loads(line)
                        except Exception:
                            text_acc += line
                            continue

                        token = data.get("response") or data.get("text") or data.get("payload") or data.get("content")
                        if isinstance(token, dict):
                            token = token.get("content") or token.get("text") or ""
                        if token:
                            # token may be incremental; append as string
                            text_acc += str(token)
            except Exception as e:
                # on error return a short diagnostic string
                return f"[error calling model: {e}]"

            return text_acc.strip()

        # iterate exchanges
        for exch in range(1, num_exchanges + 1):
            # handle optional system directives in schedule
            sched_entry = memory_schedule.get(str(exch), {})
            if isinstance(sched_entry, dict) and "system" in sched_entry:
                directive = sched_entry.get("system", "")
                if "remove I0" in directive:
                    I0_present = False
                if "restore I0" in directive:
                    I0_present = True

            # determine speaker for this exchange (use the per-request starter)
            is_giuseppe_turn = (exch % 2 == 1) if giuseppe_starts else (exch % 2 == 0)
            speaker_key = "giuseppe" if is_giuseppe_turn else "martina"
            agent_cfg = agents_cfg.get(speaker_key, {})
            speaker_name = agent_cfg.get("display_name", speaker_key.capitalize())

            # determine memory spec for this speaker
            mem_spec = None
            if isinstance(sched_entry, dict):
                mem_spec = sched_entry.get(speaker_key)
            if not mem_spec:
                # fallback to empty memory
                mem_spec = ""

            memory_fragment = materialize_memory(mem_spec, G, M, I0, I0_present)

            # prepare agent prompts
            agent_system_template = agent_cfg.get("system_prompt_template", "")
            # Choose what to present as the 'user_input' variable for the agent:
            # - for the very first exchange use I0 (the real user prompt)
            # - for subsequent exchanges prefer the most recent turn from the OTHER speaker
            if exch == 1:
                current_user_input = I0
            else:
                if is_giuseppe_turn:
                    # Agente 2 is speaking now, so prefer Agente 1's last turn if available
                    current_user_input = M[-1] if len(M) > 0 else I0
                else:
                    # Agente 1 is speaking now, prefer Agente 2's last turn
                    current_user_input = G[-1] if len(G) > 0 else I0

            # sanitize the current_user_input to avoid meta labels being echoed
            current_user_input = sanitize_user_input(current_user_input)
            # render the agent's system template with context (this contains persona details)
            rendered_agent_system = render_template(agent_system_template, {"user_input": current_user_input, "memory": memory_fragment})
            # strict persona envelope that enforces character, tone and format
            prepend_instr = (
                f"You are {speaker_name}. Follow the persona described below exactly and never break character. "
                "Speak in first person. Never use your own name in your responses; always speak as 'I'. "
                "Do NOT emit meta labels like 'FIRST TURN' or 'USER INPUT'. "
                "Do NOT repeat verbatim any phrase used earlier in this conversation by either speaker. Avoid reusing unique n-grams (4+ words) from prior turns; invent new metaphors and examples. "
                "Consult the supplied 'prior_responses' field and produce novel wording. Respond directly to the interlocutor. "
                "Strict formatting: 2-3 short sentences, max 200 characters."
            )
            # compose final system prompt: strict envelope + rendered persona template
            agent_system_prompt = prepend_instr + "\n\nPersona:\n" + rendered_agent_system

            # For the very first exchange we pass an empty history so the first responder doesn't consult the other agent
            if exch == 1:
                serialized_history = ""
            else:
                exchange_history = []
                # build a simple serialized history available to the agent
                # BUT: only include turns by the OTHER agent to prevent the current agent from copying its own prior turns
                for i, text in enumerate(G, start=1):
                    if not is_giuseppe_turn:  # if it's Agente 1's turn, include Agente 2's turns
                        exchange_history.append({"speaker": "Agente 2", "exchange": i, "text": text})
                for i, text in enumerate(M, start=1):
                    if is_giuseppe_turn:  # if it's Agente 2's turn, include Agente 1's turns
                        exchange_history.append({"speaker": "Agente 1", "exchange": i, "text": text})

                # For simplicity, provide the concatenated history (only from other speaker)
                serialized_history = json.dumps(exchange_history, ensure_ascii=False)

            # render the agent turn using the agent_turn_template
            agent_turn_template = SETTINGS.get("prompt_templates", {}).get("agent_turn_template", "")
            # remove conditional 'If FIRST turn' / 'If NOT first turn' lines that small models may echo
            agent_turn_template = preprocess_agent_turn_template(agent_turn_template, exch == 1)
            
            # Get prior responses to prevent repetition
            prior_responses = format_prior_responses(G, M, is_giuseppe_turn)
            
            ctx = {
                "system_header": f"Exchange {exch} — {speaker_name}",
                "agent_system_prompt": agent_system_prompt,
                "exchange_history": serialized_history,
                "all_prior_responses": "\n".join(G+M),
                "response_length_hint": runtime_defaults.get("response_length_hint", "short (1-3 sentences)"),
                "speaker": speaker_name,
                "memory": memory_fragment,
                "prior_responses": prior_responses,
            }
            composed = render_template(agent_turn_template, ctx)

            # decide which model to use for this exchange (configurable)
            model_name = select_model_for_exchange(exch, OLLAMA_MODEL)
            print(f"[/chat] Exchange {exch} using model: {model_name}", file=sys.stderr)

            # call the model and store the result
            turn_text = await call_ollama_for(composed, model_override=model_name)
            # sanitize model output to remove meta labels and encourage first-person
            turn_text = sanitize_model_response(turn_text, speaker_name)

            # Enforce 200 character limit
            turn_text = enforce_character_limit(turn_text, max_chars=200)
            # Check similarity against ALL prior turns (both speakers) and retry up to 2 times
            all_prior = G + M
            attempts = 0
            max_attempts = 3
            while exch > 1 and attempts < max_attempts and is_too_similar(turn_text, all_prior, threshold=0.6):
                attempts += 1
                regen_ctx = ctx.copy()
                regen_ctx["prior_responses"] = format_prior_responses(G, M, is_giuseppe_turn) + "\n\n⚠️ WARNING: Your last response was too similar to a prior one. Generate a COMPLETELY DIFFERENT argument or angle. STRONGER: Avoid repeating phrases or structures; change metaphors and examples. STRICT: 2–3 lines max, 200 chars max."
                regen_composed = render_template(agent_turn_template, regen_ctx)
                candidate = await call_ollama_for(regen_composed)
                candidate = sanitize_model_response(candidate, speaker_name)
                candidate = enforce_character_limit(candidate, max_chars=200)
                # if candidate is sufficiently different, accept it
                if not is_too_similar(candidate, all_prior, threshold=0.65):
                    turn_text = candidate
                    break
                # otherwise, loop and try again (up to max_attempts)
                turn_text = candidate

            if is_giuseppe_turn:
                G.append(turn_text)
            else:
                M.append(turn_text)

            print(f"[/chat] Exchange {exch} — {speaker_name}: {turn_text[:50]}...", file=sys.stderr)

    # build final turns interleaving Agente 2 and Agente 1 according to exchanges
    turns = []
    g_idx = 0
    m_idx = 0
    for exch in range(1, num_exchanges + 1):
        is_giuseppe_turn = (exch % 2 == 1) if giuseppe_starts else (exch % 2 == 0)
        if is_giuseppe_turn:
            text = G[g_idx] if g_idx < len(G) else ""
            turns.append({"speaker": "Agente 2", "exchange": exch, "text": text})
            g_idx += 1
        else:
            text = M[m_idx] if m_idx < len(M) else ""
            turns.append({"speaker": "Agente 1", "exchange": exch, "text": text})
            m_idx += 1

    # compute simple token and energy estimates
    all_text = I0 + "\n" + "\n".join([t["text"] for t in turns])
    total_chars = len(all_text)
    # approximation from plan: tokens ≈ chars / 4
    T_tot = max(1, round(total_chars / 4))
    k_E = float(SETTINGS.get("display", {}).get("k_E_default", 1e-6))
    E_tot = T_tot * k_E

    print(f"[/chat] Dialogue complete. Chars: {total_chars}, Tokens: {T_tot}, Energy: {E_tot}", file=sys.stderr)

    result = {
        "input": I0,
        "turns": turns,
        "metrics": {"chars": total_chars, "tokens": T_tot, "energy": E_tot},
    }

    return result


@app.post("/stream_chat")
async def stream_chat(request: ChatRequest):
    """Stream the orchestrated dialogue as newline-delimited JSON events.
    
    Each event is a complete JSON object on its own line:
    {"type": "turn", "exchange": 1, "speaker": "Agente 2", "text": "..."}
    {"type": "metrics", "chars": 5000, "tokens": 1250, "energy": 0.00125}
    """

    print(f"[/stream_chat] Request received with prompt: {request.prompt[:60]}...", file=sys.stderr)

    dialogue_cfg = SETTINGS.get("dialogue", {})
    agents_cfg = SETTINGS.get("agents", {})
    variables_cfg = SETTINGS.get("variables", {})
    runtime_defaults = variables_cfg.get("runtime_defaults", {})

    num_exchanges = int(dialogue_cfg.get("num_exchanges", 7))
    memory_schedule = dialogue_cfg.get("memory_schedule", {})

    G = []
    M = []
    I0 = request.prompt
    I0_present = True

    async def event_stream():
        nonlocal G, M, I0_present

        async with httpx.AsyncClient(timeout=60.0) as client:

            async def call_ollama_for(prompt_text: str, model_override: str | None = None) -> str:
                text_acc = ""
                max_tokens = int(runtime_defaults.get("max_tokens_per_reply", 40))
                model_to_use = model_override or OLLAMA_MODEL
                try:
                    async with client.stream("POST", OLLAMA_URL, json={
                        "model": model_to_use,
                        "prompt": prompt_text,
                        "num_predict": max_tokens,
                        "temperature": 0.7,
                        "top_k": 40,
                        "top_p": 0.9
                    }) as resp:
                        async for line in resp.aiter_lines():
                            if not line:
                                continue
                            try:
                                data = json.loads(line)
                            except Exception:
                                text_acc += line
                                continue

                            token = data.get("response") or data.get("text") or data.get("payload") or data.get("content")
                            if isinstance(token, dict):
                                token = token.get("content") or token.get("text") or ""
                            if token:
                                text_acc += str(token)
                except Exception as e:
                    return f"[error calling model: {e}]"
                return text_acc.strip()

            from difflib import SequenceMatcher

            def is_too_similar(response: str, prior_list: list, threshold: float = 0.7) -> bool:
                """Robust similarity check combining token Jaccard, SequenceMatcher ratio, and substring checks.

                Returns True if any metric exceeds the threshold.
                """
                if not prior_list or not response:
                    return False
                r = response.lower().strip()
                r_words = set(r.split())
                for prior in prior_list:
                    p = (prior or "").lower().strip()
                    if not p:
                        continue
                    p_words = set(p.split())
                    # Jaccard-like overlap
                    if r_words and p_words:
                        jaccard = len(r_words & p_words) / max(len(r_words), len(p_words))
                        if jaccard > threshold:
                            return True
                    # Sequence similarity
                    seq = SequenceMatcher(None, r, p).ratio()
                    if seq > threshold:
                        return True
                    # Substring containment (long substrings)
                    if len(r) > 20 and r in p:
                        return True
                    if len(p) > 20 and p in r:
                        return True
                return False

            def enforce_character_limit(text: str, max_chars: int = 200) -> str:
                """Trim response to max_chars if it exceeds the limit. Cut at sentence boundary if possible."""
                if len(text) <= max_chars:
                    return text
                # Try to find a sentence boundary (period, question mark, exclamation) within the limit
                trimmed = text[:max_chars]
                for char in ['.', '?', '!']:
                    last_idx = trimmed.rfind(char)
                    if last_idx > 0:
                        return trimmed[:last_idx + 1]
                # If no sentence boundary, just trim to max_chars
                return trimmed.rstrip()

            def materialize_memory(spec: str, g_list, m_list, i0_val, i0_avail) -> str:
                """Helper to materialize memory spec outside loop to avoid closure issues."""
                if not spec or not isinstance(spec, str):
                    return ""
                parts = [p.strip() for p in spec.split("+")]
                pieces = []
                for p in parts:
                    if p == "I0":
                        pieces.append(i0_val if i0_avail else "")
                    elif p.startswith("G"):
                        try:
                            idx = int(p[1:]) - 1
                            pieces.append(g_list[idx] if idx < len(g_list) else "")
                        except Exception:
                            pieces.append("")
                    elif p.startswith("M"):
                        try:
                            idx = int(p[1:]) - 1
                            pieces.append(m_list[idx] if idx < len(m_list) else "")
                        except Exception:
                            pieces.append("")
                    else:
                        pieces.append(p)
                return " \n---\n ".join([s for s in pieces if s])

            def format_prior_responses(g_list, m_list, is_giuseppe: bool) -> str:
                """Format prior responses by the current speaker to prevent repetition."""
                prior_list = g_list if is_giuseppe else m_list
                if not prior_list:
                    return ""
                prior_str = "\n".join([f"- {text}" for text in prior_list])
                return f"Your prior responses (DO NOT repeat these exact phrases or ideas):\n{prior_str}"

            # decide who starts for this entire conversation (may alternate between requests)
            giuseppe_starts = toggle_giuseppe_start(dialogue_cfg.get("giuseppe_starts", True))

            for exch in range(1, num_exchanges + 1):
                sched_entry = memory_schedule.get(str(exch), {})
                if isinstance(sched_entry, dict) and "system" in sched_entry:
                    directive = sched_entry.get("system", "")
                    if "remove I0" in directive:
                        I0_present = False
                    if "restore I0" in directive:
                        I0_present = True

                # determine speaker for this exchange (use the per-request starter)
                is_giuseppe_turn = (exch % 2 == 1) if giuseppe_starts else (exch % 2 == 0)
                speaker_key = "giuseppe" if is_giuseppe_turn else "martina"
                agent_cfg = agents_cfg.get(speaker_key, {})
                speaker_name = agent_cfg.get("display_name", speaker_key.capitalize())

                mem_spec = ""
                if isinstance(sched_entry, dict):
                    mem_spec = sched_entry.get(speaker_key, "")

                memory_fragment = materialize_memory(mem_spec, G, M, I0, I0_present)

                agent_system_template = agent_cfg.get("system_prompt_template", "")
                # Choose what to present as the 'user_input' variable for the agent in streaming mode:
                # - for the very first exchange use I0 (the real user prompt)
                # - for subsequent exchanges prefer the most recent turn from the OTHER speaker
                if exch == 1:
                    current_user_input = I0
                else:
                    if is_giuseppe_turn:
                        current_user_input = M[-1] if len(M) > 0 else I0
                    else:
                        current_user_input = G[-1] if len(G) > 0 else I0

                # sanitize and render persona template
                current_user_input = sanitize_user_input(current_user_input)
                rendered_agent_system = render_template(agent_system_template, {"user_input": current_user_input, "memory": memory_fragment})
                prepend_instr = (
                    f"You are {speaker_name}. Follow the persona described below exactly and never break character. "
                    "Speak in first person. Do NOT emit meta labels like 'FIRST TURN' or 'USER INPUT'. "
                    "Do NOT repeat verbatim any phrase used earlier in this conversation by either speaker. "
                    "Consult the supplied 'prior_responses' field and produce novel wording. Respond directly to the interlocutor. "
                    "Strict formatting: 2-3 short sentences, max 200 characters."
                )
                agent_system_prompt = prepend_instr + "\n\nPersona:\n" + rendered_agent_system

                # For the very first exchange do not provide prior exchanges so the initial responder doesn't consult the other agent
                if exch == 1:
                    serialized_history = ""
                else:
                    exchange_history = []
                    # build a simple serialized history available to the agent
                    # BUT: only include turns by the OTHER agent to prevent the current agent from copying its own prior turns
                    for i, text in enumerate(G, start=1):
                        if not is_giuseppe_turn:  # if it's Agente 1's turn, include Agente 2's turns
                            exchange_history.append({"speaker": "Agente 2", "exchange": i, "text": text})
                    for i, text in enumerate(M, start=1):
                        if is_giuseppe_turn:  # if it's Agente 2's turn, include Agente 1's turns
                            exchange_history.append({"speaker": "Agente 1", "exchange": i, "text": text})
                    serialized_history = json.dumps(exchange_history, ensure_ascii=False)

                agent_turn_template = SETTINGS.get("prompt_templates", {}).get("agent_turn_template", "")
                
                # Get prior responses to prevent repetition
                prior_responses = format_prior_responses(G, M, is_giuseppe_turn)
                
                ctx = {
                    "system_header": f"Exchange {exch} — {speaker_name}",
                    "agent_system_prompt": agent_system_prompt,
                    "exchange_history": serialized_history,
                    "all_prior_responses": "\n".join(G+M),
                    "response_length_hint": runtime_defaults.get("response_length_hint", "short (1-3 sentences)"),
                    "speaker": speaker_name,
                    "memory": memory_fragment,
                    "prior_responses": prior_responses,
                }
                composed = render_template(agent_turn_template, ctx)

                # decide which model to use for this exchange (configurable)
                model_name = select_model_for_exchange(exch, OLLAMA_MODEL)
                print(f"[/stream_chat] Exchange {exch} using model: {model_name}", file=sys.stderr)

                # call the model
                turn_text = await call_ollama_for(composed, model_override=model_name)
                # sanitize model output to remove meta labels and encourage first-person
                turn_text = sanitize_model_response(turn_text, speaker_name)

                # Enforce 200 character limit
                turn_text = enforce_character_limit(turn_text, max_chars=200)
                # Check similarity against ALL prior turns (both speakers) and retry up to 3 times
                all_prior = G + M
                attempts = 0
                max_attempts = 3
                while exch > 1 and attempts < max_attempts and (is_too_similar(turn_text, all_prior, threshold=0.6) or contains_repeated_ngram(turn_text, all_prior, n=4)):
                    attempts += 1
                    regen_ctx = ctx.copy()
                    regen_ctx["prior_responses"] = format_prior_responses(G, M, is_giuseppe_turn) + "\n\n⚠️ WARNING: Your last response was too similar to a prior one. Generate a COMPLETELY DIFFERENT argument or angle. STRONGER: Avoid repeating phrases, structures, and exact 4-word sequences (n-grams). Invent new metaphors and examples. STRICT: 2–3 lines max, 200 chars max."
                    regen_composed = render_template(agent_turn_template, regen_ctx)
                    print(f"[/chat] Regeneration attempt {attempts} for exchange {exch} using model: {model_name}", file=sys.stderr)
                    candidate = await call_ollama_for(regen_composed, model_override=model_name)
                    candidate = sanitize_model_response(candidate, speaker_name)
                    candidate = enforce_character_limit(candidate, max_chars=200)
                    if not (is_too_similar(candidate, all_prior, threshold=0.65) or contains_repeated_ngram(candidate, all_prior, n=4)):
                        turn_text = candidate
                        break
                    turn_text = candidate

                if is_giuseppe_turn:
                    G.append(turn_text)
                else:
                    M.append(turn_text)

                # emit a turn event (newline-delimited JSON)
                turn_obj = {"type": "turn", "exchange": exch, "speaker": speaker_name, "text": turn_text}
                yield json.dumps(turn_obj, ensure_ascii=False) + "\n"

                print(f"[/stream_chat] Exchange {exch} — {speaker_name}: {turn_text[:50]}...", file=sys.stderr)

            # final metrics
            turns = []
            g_idx = 0
            m_idx = 0
            for exch in range(1, num_exchanges + 1):
                giuseppe_starts = bool(dialogue_cfg.get("giuseppe_starts", True))
                is_giuseppe_turn = (exch % 2 == 1) if giuseppe_starts else (exch % 2 == 0)
                if is_giuseppe_turn:
                    text = G[g_idx] if g_idx < len(G) else ""
                    turns.append({"speaker": "Agente 2", "exchange": exch, "text": text})
                    g_idx += 1
                else:
                    text = M[m_idx] if m_idx < len(M) else ""
                    turns.append({"speaker": "Agente 1", "exchange": exch, "text": text})
                    m_idx += 1

            all_text = I0 + "\n" + "\n".join([t["text"] for t in turns])
            total_chars = len(all_text)
            T_tot = max(1, round(total_chars / 4))
            k_E = float(SETTINGS.get("display", {}).get("k_E_default", 1e-6))
            E_tot = T_tot * k_E

            metrics_obj = {"type": "metrics", "chars": total_chars, "tokens": T_tot, "energy": E_tot}
            yield json.dumps(metrics_obj, ensure_ascii=False) + "\n"

            print(f"[/stream_chat] Dialogue complete. Chars: {total_chars}, Tokens: {T_tot}, Energy: {E_tot}", file=sys.stderr)

    return StreamingResponse(event_stream(), media_type="text/plain")


@app.post("/tts")
async def tts(request: TTSRequest):
    text = request.text.strip()
    voice = (request.voice or "").strip() or "en-US-JennyNeural"
    pitch = pitch_to_edge_tts(request.pitch)
    rate = rate_to_edge_tts(request.rate)

    if not text:
        raise HTTPException(status_code=400, detail="Text is empty")

    try:
        import edge_tts
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"edge-tts is not available: {e}")

    temp_path = Path(tempfile.gettempdir()) / f"machine-gap-tts-{uuid.uuid4().hex}.mp3"

    try:
        communicate = edge_tts.Communicate(text, voice=voice, pitch=pitch, rate=rate)
        await communicate.save(str(temp_path))
        audio_bytes = temp_path.read_bytes()
        return Response(content=audio_bytes, media_type="audio/mpeg")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"TTS synthesis failed: {e}")
    finally:
        try:
            temp_path.unlink(missing_ok=True)
        except Exception:
            pass


# -------------------------------------------------
# Serve the static files (HTML, CSS, JS)
# -------------------------------------------------
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/")
async def index():
    return FileResponse("static/index.html")


# Development helper endpoints to GET/PUT settings.json so the UI can edit prompts.
@app.get("/settings")
async def get_settings():
    try:
        text = Path("settings.json").read_text(encoding="utf-8")
        return json.loads(text)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not read settings.json: {e}")


@app.put("/settings")
async def put_settings(payload: dict):
    """Overwrite settings.json with the provided JSON payload.

    WARNING: This endpoint is intended for local development only.
    """
    try:
        content = json.dumps(payload, ensure_ascii=False, indent=2)
        Path("settings.json").write_text(content, encoding="utf-8")
        # reload into memory
        global SETTINGS, OLLAMA_MODEL
        SETTINGS = payload
        OLLAMA_MODEL = SETTINGS.get("ollama_model", OLLAMA_MODEL)
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not write settings.json: {e}")
