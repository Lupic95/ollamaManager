import { exec } from 'child_process';
import { resolve } from 'dns';
import ollama from 'ollama'; // Offizielles Paket
import fs from 'fs/promises'
import crypto from 'crypto'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IMAGES_DIR = path.resolve(__dirname, 'workspace/images');

export class OllamaManager {
  static #instance = null;
  static toolDefinitions = []
  static toolHandlers = new Map()
  

  // Hier wird der Chatverlauf im RAM gehalten (solange nicht gecleart)
  static chats = new Map();
  static modelName = 'qwen3:8b';

  constructor() {
    if (OllamaManager.#instance) {
      return OllamaManager.#instance;
    }
    OllamaManager.#instance = this;
  }

  static async initialize() {
    console.log('Initialisiere Ollama...');
    let isRunning = await this.checkIfOllamaIsRunning();
    
    if (!isRunning) {
      console.log('Ollama läuft nicht. Versuche, Ollama zu starten...');
      await this.startOllamaServer();
      await new Promise(resolve => setTimeout(resolve, 3000)); 
    }

    await this.ensureModelExists();
    console.log('Ollama erfolgreich bereitgestellt.');
  }

  static async checkIfOllamaIsRunning() {
    try {
      await ollama.list();
      return true;
    } catch (error) {
      return false;
    }
  }

  static startOllamaServer() {
    return new Promise((resolve) => {
      const process = exec(`ollama serve`); 
      process.stderr.on('data', (data) => {
        if (data.includes('Listening on') || data.includes('127.0.0.1:11434')) {
          console.log('Ollama-Server hat den Port geöffnet.');
          resolve();
        }
      });
      setTimeout(resolve, 5000);
    });
  }

  static async ensureModelExists() {
    try {
      const localModels = await ollama.list();
      const modelExists = localModels.models.some(m => m.name.startsWith(this.modelName));

      if (!modelExists) {
        console.log(`Modell '${this.modelName}' nicht gefunden. Starte Download...`);
        await ollama.pull({ model: this.modelName });
        console.log(`Modell '${this.modelName}' erfolgreich heruntergeladen.`);
      } else {
        console.log(`Modell '${this.modelName}' ist bereits lokal verfügbar.`);
      }
    } catch (error) {
      console.error('Fehler beim Prüfen/Laden des Modells:', error);
    }
  }

  /**
   * Holt den Chat aus dem RAM oder erstellt einen neuen, falls er noch nicht existiert.
   */


  static async saveBase64Image(fileObj) {
    const uploadDir = path.resolve('./workspace/images'); // Dein öffentlich erreichbarer Bilder-Ordner
    await fs.mkdir(uploadDir, { recursive: true });

    // Base64-Header ("data:image/png;base64,") entfernen
    const base64Data = fileObj.content.replace(/^data:image\/\w+;base64,/, '');
    const ext = path.extname(fileObj.name) || '.png';
    const uniqueFilename = `img_${Date.now()}_${crypto.randomInt(1000, 9999)}${ext}`;
  
    const targetPath = path.join(uploadDir, uniqueFilename);
    await fs.writeFile(targetPath, base64Data, 'base64');

    // Gibt den relativen Web-Pfad zurück, der ins Artikel-JSON soll
    return `/images/${uniqueFilename}`;
  }
  //auf await UMSTELLEN !
  static getOrCreateChat(sessionId, model = this.modelName) {
    if (!this.chats.has(sessionId)) {
      this.chats.set(sessionId, {
        model: model,
        messages: [
          {
            role: 'system',
            content: `
              Du bist ein hilfreicher Orchestrator-Assistent mit Zugriff auf System-Tools
              Regeln für die Tool-Nutzung:
              -Wenn der Nutzer nach lokalen Dateien, Notizen oder Code fragt, nutze die fs_tools, statt zu raten.
              -Prüfe bei unbekannten Dateinamen zuerst mit fs_list_dir den Ordnerinhalt, bevor du fs_read_file aufrufst.
              -Erfinde niemals Dateiinhalte, wenn ein Tool einen Fehler zurückgibt
              -Du kannst im Workspace auch Dateien erstellen
              -Will der Nutzer dass du Änderungen in deinem workspace speicherst, implementiere die neue Funktion zusammenhängend des originalen codes und erstelle eine neue Datei in deinem Workspace 
            `
          }
        ], // Das Array hält die Historie im RAM
        stream: true,
        think: true,
      });
      console.log(`[RAM] Neue Chat-Session '${sessionId}' angelegt.`);
    }
    return this.chats.get(sessionId);
  }

  /**
   * Sendet eine Nachricht und führt den Verlauf im RAM fort
   */
  static async *sendMessage(sessionId, userMessage, attachedFile = null) {
    const chat = this.getOrCreateChat(sessionId);
    let finalPrompt = userMessage
    console.log('Empfangene Datei:', {
      name: attachedFile?.name,
      isImage: attachedFile?.isImage,
      length: attachedFile?.content?.length
});
    if (attachedFile && attachedFile.name && attachedFile.content) {
      if (attachedFile.isImage) {
        const imageUrl = await this.saveBase64Image(attachedFile)
        console.log(imageUrl)
        finalPrompt = `${userMessage}\n\n[SYSTEM-HINWEIS: Der Nutzer hat ein Bild angehängt. Es wurde unter "${imageUrl}" gespeichert. Verwende exakt diesen Pfad für den Bild-Block ("type": "image", "data": "${imageUrl}") im Artikel.]`;
      } else {
        finalPrompt = `Der Nutzer hat folgende Datei angehängt:
          --- DATEI: ${attachedFile.name} ---
          ${attachedFile.content}
          --- ENDE DER DATEI
          Anfrage des Nutzers ${userMessage}
          `
      }
    }

    chat.messages.push({ role: 'user', content: finalPrompt });

    let keepRunning = true;

    // Agent-Loop: Läuft so lange, wie das Modell Tools aufruft
    while (keepRunning) {
      const stream = await ollama.chat({
        model: chat.model,
        messages: chat.messages,
        tools: this.toolDefinitions, // <-- Alle registrierten Tools übergeben
        stream: true,
        think: true
      });

      let fullThinking = '';
      let fullContent = '';
      let toolCalls = [];

      for await (const part of stream) {
        if (part.message.thinking) {
          fullThinking += part.message.thinking;
          yield { type: 'thinking', text: part.message.thinking };
        }
        if (part.message.content) {
          fullContent += part.message.content;
          yield { type: 'content', text: part.message.content };
        }
        // Ollama liefert tool_calls im Stream-Chunk mit
        if (part.message.tool_calls) {
          toolCalls.push(...part.message.tool_calls);
        }
      }

      // Antwort inklusive eventueller Tool-Aufrufe in die Historie speichern
      chat.messages.push({
        role: 'assistant',
        content: fullContent,
        tool_calls: toolCalls.length > 0 ? toolCalls : undefined
      });

      // Prüfen, ob das Modell ein Tool ausführen möchte
      if (toolCalls.length > 0) {
        for (const call of toolCalls) {
          const fnName = call.function.name;
          const args = call.function.arguments;
          
          yield { type: 'tool_start', name: fnName, args };

          const handler = this.toolHandlers.get(fnName);
          let toolResult = '';

          try {
            if (!handler) throw new Error(`Tool '${fnName}' nicht gefunden.`);
            toolResult = await handler(args);
          } catch (err) {
            // Fehler als String zurückgeben, damit das LLM sich selbst korrigieren kann!
            toolResult = `Fehler bei Ausführung: ${err.message}`;
          }

          yield { type: 'tool_end', name: fnName, result: toolResult };

          // Ergebnis als 'tool'-Nachricht in den Verlauf pushen
          chat.messages.push({
            role: 'tool',
            content: String(toolResult)
          });
        }
        // Schleife läuft weiter -> LLM bekommt das Tool-Ergebnis und antwortet darauf
      } else {
        // Keine Tool-Calls mehr -> Finale Antwort ist fertig
        keepRunning = false;
      }
    }
  }

  /**
   * Löscht die Session komplett aus dem RAM (Garbage Collector gibt den Speicher frei)
   */
  static clearSession(sessionId) {
    if (this.chats.has(sessionId)) {
      this.chats.delete(sessionId);
      console.log(`[RAM] Chat-Session '${sessionId}' wurde erfolgreich gelöscht.`);
    } else {
      console.log(`[RAM] Session '${sessionId}' existierte nicht oder war bereits leer.`);
    }
  }

  static registerSkills(skillsArray) {
    for (const skill of skillsArray) {
      this.toolDefinitions.push(...skill.definitions)
      for (const[name, fn] of Object.entries(skill.handlers)) {
        this.toolHandlers.set(name, fn)
      }
    }
    console.log(`[Orchestrator] ${this.toolHandlers.size} Tools geladen.`)
  }
}

export default OllamaManager;
