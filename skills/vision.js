import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const FLASK_URL = 'http://127.0.0.1:5000/vision'
const WORKSPACE_DIR = path.resolve(__dirname, '../../express/workspace')



export const visionSkill = {
  definitions: [
    {
      type: 'function',
      function: {
        name: 'vision_remove_background',
        description: 'Erkennt ein Objekt auf einem Bild und entfernt den Hintergrund (erzeugt ein transparentes PNG). Nutze dieses Tool, wenn der Nutzer ein Objekt freistellen oder den Hintergrund entfernen möchte.',
        parameters: {
          type: 'object',
          properties: {
            image_filename: {
              type: 'string',
              description: 'Dateiname oder relativer Pfad des Bildes im Workspace (z.B. "images/img_1234.jpg").'
            },
            target_object: {
              type: 'string',
              description: 'Optional: Englisches Wort für das Objekt, das freigestellt werden soll (z.B. "person", "dog", "car", "bottle"). Leer lassen, wenn alle Hauptobjekte freigestellt werden sollen.'
            }
          },
          required: ['image_filename']
        }
      }
    }
  ],

  handlers: {
    async vision_remove_background({ image_filename, target_object }) {
      // Sicherheitscheck wie im Filesystem-Skill
      const cleanFilename = image_filename.replace(/^\/+/, '')
      const fullInputPath = path.resolve(WORKSPACE_DIR, cleanFilename)

      console.log(`full input path ${fullInputPath}`)
      if (!fullInputPath.startsWith(WORKSPACE_DIR)) {
        throw new Error('Ungültiger Bildpfad außerhalb des Workspaces.');
      }

      // HTTP-Request an Flask (mit 30s Timeout, falls das Modell beim ersten Mal lädt)
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);

      try {
        const response = await fetch(`${FLASK_URL}/remove-background`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image_path: fullInputPath,
            target_class: target_object || null
          }),
          signal: controller.signal
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || `Flask HTTP-Fehler ${response.status}`);
        }

        // Gibt dem LLM den Pfad des fertigen transparenten PNGs zurück
        return `Hintergrund erfolgreich entfernt! Gib dem Nutzer dieses Ergebnis als Markdown-Bild aus: ![Freigestelltes Bild](/processed/${data.filename})`
      } finally {
        clearTimeout(timeout);
      }
    }
  }
};
