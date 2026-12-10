import fs from 'fs/promises';
import path from 'path';

const BASE_DIR = path.resolve('./workspace');
await fs.mkdir(BASE_DIR, { recursive: true });

function safePath(userPath = '.') {
  const resolved = path.resolve(BASE_DIR, userPath);
  if (!resolved.startsWith(BASE_DIR)) {
    throw new Error('Zugriff verweigert: Pfad liegt außerhalb des erlaubten Bereichs.');
  }
  return resolved;
}

export const filesystemSkill = {
  definitions: [
    {
      type: 'function',
      function: {
        name: 'fs_list_dir',
        description: 'Listet alle Dateien und Unterordner in einem Verzeichnis des Workspaces auf.',
        parameters: {
          type: 'object',
          properties: {
            folderpath: { 
              type: 'string', 
              description: 'Relativer Ordnerpfad im Workspace (nutze "." für das Hauptverzeichnis).' 
            }
          },
          required: ['folderpath']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'fs_read_file',
        description: 'Liest den Inhalt einer Datei im Workspace.',
        parameters: {
          type: 'object',
          properties: {
            filepath: { type: 'string', description: 'Relativer Pfad zur Datei, z.B. "test.txt"' }
          },
          required: ['filepath']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'fs_write_file',
        description: 'Erstellt oder überschreibt eine Datei im Workspace.',
        parameters: {
          type: 'object',
          properties: {
            filepath: { type: 'string', description: 'Relativer Pfad zur Datei, z.B. "test.txt"' },
            content: { type: 'string', description: 'Der zu schreibende Text' }
          },
          required: ['filepath', 'content']
        }
      }
    }
  ],

  handlers: {
    async fs_list_dir({ folderpath = '.' }) {
      const target = safePath(folderpath);
      const entries = await fs.readdir(target, { withFileTypes: true });
      if (entries.length === 0) return 'Der Ordner ist leer.';
      return entries.map(e => `${e.isDirectory() ? '[ORDNER]' : '[DATEI]'} ${e.name}`).join('\n');
    },
    async fs_read_file({ filepath }) {
      const target = safePath(filepath);
      return await fs.readFile(target, 'utf-8');
    },
    async fs_write_file({ filepath, content }) {
      const target = safePath(filepath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, 'utf-8');
      return `Datei erfolgreich unter '${filepath}' gespeichert.`;
    }
  }
};
