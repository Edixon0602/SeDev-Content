# Motor de Prospección Multicanal · Nevox (`prospeccion/`)

Guía operativa del sistema de outreach v2 (actualizada al `2026-12-28`).

## Canales activos y metas diarias (L–V)

| Canal | Meta diaria | Track / Mercado | Herramienta / Script | Regla clave |
| :--- | :---: | :--- | :--- | :--- |
| **Cold Email (Brevo)** | **60 nuevos** (30 ES + 30 EN) + follow-ups FIFO | Track A (Agencias) y Track B (Negocios) · ES / US / UK | `apify_leads.js`, `verify_smtp.js`, `send_emails.js`, `send_followups.js` | Prospectos **exclusivos** de Email. 45–65 palabras, SMTP verificado, valor rápido gratis, firma `Edixon Serrano / nevox.pro`. |
| **WhatsApp Directo** | **12 chats nuevos** | Track B Hispano (ES / US Hispano / LATAM) — prospectos **exclusivos** | `whatsapp_queue.js` (`build` / `open` / `mark-sent`) | Envío manual asistido (`wa.me/?text=`) desde WhatsApp Business de Nevox. 2 líneas, **0 enlaces** en toque #1, **0 solape** con Email/LinkedIn. |
| **LinkedIn Directo** | **15 conexiones** | Track A y B (ES + EN) — prospectos **exclusivos** | `linkedin_queue.js` (`build` / `open` / `mark`) | **0 solape** con Email/WhatsApp. Paso 1: conexión **sin nota**. Paso 2: DM nativo corto de 2 líneas solo al aceptar (sin mencionar correos). |
| **Instagram DMs** | **Pausado (`0`)** | — | — | Desactivado (`ig_enabled: false`) por bajo retorno en frío. |

> **Fines de semana (`weekend_followups_only: true`):** solo se disparan follow-ups pendientes en cola FIFO.

---

## Límites de seguridad por remitente (Email)

Configurados en [config.json](config.json):
- `serrano@nevox.pro` (dominio principal): máx. **6 nuevos** / **12 totales** al día.
- `serrano@serranodev.space`, `serrano@trynevox.site`, `serrano@getnevox.online`: máx. **18 nuevos** / **30 totales** al día cada uno.

---

## Comandos operativos diarios

```powershell
# 1. Extraer decisores vía Apify (peakydev para US/UK, pipelinelabs para ES/LATAM) + auditoría web + verificación SMTP
node prospeccion/apify_leads.js --actor pipelinelabs --country "Spain" --keywords "clinica,reformas,inmobiliaria" --limit 60 --audit --out leads_es.json
node prospeccion/apify_leads.js --actor peakydev --country "United States,United Kingdom" --keywords "dental,roofing,solar,med spa" --limit 100 --audit --out leads_en.json

# 2. Enviar correos nuevos y cola FIFO de follow-ups
node prospeccion/send_emails.js prospeccion/batches/emails_YYYY-MM-DD.json --send
node prospeccion/send_followups.js --send

# 3. WhatsApp Directo (12/día Track B Hispano — negocios distintos al email)
node prospeccion/whatsapp_queue.js build --file leads_es.json --date YYYY-MM-DD --limit 12
node prospeccion/whatsapp_queue.js open --file prospeccion/batches/whatsapp_YYYY-MM-DD.json --limit 5
node prospeccion/whatsapp_queue.js mark-sent --file prospeccion/batches/whatsapp_YYYY-MM-DD.json

# 4. LinkedIn Multicanal (15/día — doble toque sobre decisores de Email/Apify)
node prospeccion/linkedin_queue.js build --file leads_en.json --date YYYY-MM-DD --limit 15
node prospeccion/linkedin_queue.js open --file prospeccion/batches/linkedin_YYYY-MM-DD.json --limit 5
node prospeccion/linkedin_queue.js mark --file prospeccion/batches/linkedin_YYYY-MM-DD.json --status connected

# 5. Métricas Brevo y estado del ledger / CRM
node prospeccion/brevo_stats.js --start 2026-12-22
node prospeccion/ledger.js stats
```

---

## Checklist de perfil LinkedIn (antes de arrancar conexiones)

- **Titular (bilingüe ES/EN):** `Founder @ Nevox · AI Workflow Automation & Speed-to-Lead Systems (WhatsApp / CRM / APIs) | White-Label Tech Partner for Agencies`
- **Enlace destacado:** `https://nevox.pro`
- **Destacados:** fijar 1 video corto (60s) mostrando un flujo real de respuesta + agendamiento automático.

---

## Archivos clave

- [config.json](config.json): metas diarias, límites por remitente y reglas `outreach_v2`.
- [templates_v2.md](templates_v2.md): plantillas aprobadas de Email, WhatsApp (2 pasos) y LinkedIn Multicanal.
- [ledger.json](ledger.json): base única de deduplicación y tracking (`email`, `whatsapp`, `linkedin`, `bounced`, `replied`).
- [pipeline.md](pipeline.md): CRM vivo de respuestas y fechas de toque suave (30–60 días).
