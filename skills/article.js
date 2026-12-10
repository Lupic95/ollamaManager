import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import {ApiDBQueries} from 'backend/modules/database/apiDBQueries.js'
// import { db } from '../db.js'; // Deine Datenbankverbindung (z.B. mysql2 / pg / sqlite)

const ARTICLES_DIR = path.resolve('./artikel');
await fs.mkdir(ARTICLES_DIR, { recursive: true });

// Hilfsfunktion für einen eindeutigen Key wie "art_1234567"
async function generateUniqueArticleKey() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const randomDigits = crypto.randomInt(1000000, 10000000);
    const key = `art_${randomDigits}`;
    const result = await ApiDBQueries.selectArtikelKey(key);

    if (result.length === 0) {
        return key;
    }
  }
  throw new Error('Konnte nach 20 Versuchen keinen eindeutigen Artikel-Key generieren.');
}

export const articleSkill = {
  definitions: [
    {
      type: 'function',
      function: {
        name: 'create_article',
        description: 'Erstellt einen strukturierten Artikel, speichert ihn als JSON-Datei und trägt ihn in die Datenbank ein. Nutze dieses Tool immer, wenn der Nutzer einen Artikel schreiben oder veröffentlichen möchte.',
        parameters: {
          type: 'object',
          properties: {
            heading: {
              type: 'string',
              description: 'Die Hauptüberschrift des Artikels, z.B. "Der Mülleimer".'
            },
            teaser: {
              type: 'string',
              description: 'Ein kurzer, prägnanter Teaser-Text zum Artikel.'
            },
            body: {
              type: 'array',
              description: 'Der Artikelinhalt aufgeteilt in strukturierte Blöcke.',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: ['a', 'br', 'strong', 'image'],
                    description: '"a" für normalen Fließtext, "br" für Zeilenumbruch nach Kapiteln, "strong" für wichtige hervorgehobene Wörter/Sätze, "image" für das angehängte Bild.'
                  },
                  data: {
                    type: 'string',
                    description: 'Der Textinhalt (bei "a" und "strong") oder die Bild-URL (bei "image"). Bei "br" leer lassen.'
                  },
                  meta: {
                    type: 'object',
                    properties: {
                      caption: { type: 'string', description: 'Bildunterschrift (nur bei type "image")' }
                    }
                  }
                },
                required: ['type']
              }
            }
          },
          required: ['heading', 'teaser', 'body']
        }
      }
    }
  ],

  handlers: {
    async create_article({ heading, teaser, body }) {
      // 1. Unique Key erzeugen (in Produktion idealerweise gegen DB prüfen, falls Kollision)
      const articleKey = await generateUniqueArticleKey();

      // 2. Finales JSON-Objekt exakt nach deiner Vorlage zusammenbauen
      const articleJson = {
        references: {
          article_key: articleKey
        },
        heading,
        teaser,
        body: body.map(block => {
          // Saubere Bereinigung, damit "br" wirklich nur { type: "br" } enthält
          if (block.type === 'br') return { type: 'br' };
          return block;
        })
      };

      const result = await ApiDBQueries.insertArtikelKey(articleKey)
      if(result) {
        const info = await ApiDBQueries.insertArtikelInfo(result, articleKey)
        if (info){
            if (info) console.log(`Artikel mit dem Key ${articleKey} erfolgreich angelegt`)
        }

      }

      // 3. Datenbank-Einträge (Pseudocode – an deinen DB-Treiber anpassen)
      /*
      await db.beginTransaction();
      try {
        await db.query('INSERT INTO artikel_keys (article_key) VALUES (?)', [articleKey]);
        await db.query(
          `INSERT INTO artikel_info 
           (hash, author, kategorie, bool_published, bool_important, bool_deleted) 
           VALUES (?, 1, 1, 1, 0, 0)`,
          [articleKey]
        );
        await db.commit();
      } catch (dbErr) {
        await db.rollback();
        throw new Error(`Datenbankfehler: ${dbErr.message}`);
      }
      */

      // 4. JSON-Datei speichern
      const filePath = path.join(ARTICLES_DIR, `${articleKey}.json`);
      await fs.writeFile(filePath, JSON.stringify(articleJson, null, 2), 'utf-8');

      return `Artikel "${heading}" wurde erfolgreich unter dem Key "${articleKey}" gespeichert und in der Datenbank angelegt.`;
    }
  }
};
