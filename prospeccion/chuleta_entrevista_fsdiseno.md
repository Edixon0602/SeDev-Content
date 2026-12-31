# Chuleta de Entrevista · Agencia FS Diseño (Fabián Silva)

- **Fecha y hora:** Jueves `2026-12-31` · **12:00 PM hora Venezuela** (`13:00` hora Chile)
- **Propuesta:** \$300 USD/mes (\$100 mitad de mes + \$200 fin de mes, renegociable a mitad de año) · 3h/día L–V (10:00–17:00 Chile) · 100% remoto
- **Contexto del equipo:** 4 personas · 6 clientes (casi todos en WordPress) · Ya tienen desarrollador web · Gestión por **Trello** · Control por horas
- **Motores de reservas:** **Cloudbeds** (`cloudbeds.com`) y **GoFeels** (`gofeels.com`)

---

## 1. El dolor real que tienen (y cómo hablar de él)

El problema #1 de las agencias con clientes hoteleros en WordPress + motores externos (**Cloudbeds** / **GoFeels**) es que **el usuario llega desde Google Ads al WordPress, hace clic en "Reservar", salta al subdominio/motor externo y ahí se pierde la atribución** (en GA4 la venta aparece como *Referral* de Cloudbeds/GoFeels o *Direct*, y Google Ads no optimiza bien).

### Qué decir si te preguntan cómo lo resuelves

- **Cross-Domain Tracking en GA4:**
  - Configurar el dominio del hotel (`hotel.com`) + el dominio del motor (`hotels.cloudbeds.com` / dominio de GoFeels) en *Admin → Flujos de datos → Configurar ajustes de etiquetas → Configurar dominios*.
  - Excluir pasarelas de pago (**Webpay/Transbank, MercadoPago, Stripe**) en *Lista de referencias no deseadas* para que no rompan la sesión ni se roben la atribución.
- **Cloudbeds:**
  - Integración nativa para colocar el **Measurement ID de GA4** y el **Container ID de GTM** directo en el panel de Cloudbeds (*Booking Engine → Analytics / Custom Meta Tags*).
  - Dispara eventos de ecommerce (`purchase` con `value`, `currency`, `transaction_id`).
- **GoFeels:**
  - Insertar contenedor de GTM / GA4 en el motor de reservas y escuchar el evento/página de confirmación de reserva (o `postMessage` si corre en iframe) para enviarlo como conversión a **GA4** y **Google Ads**.
  - Usar siempre **Conversion Linker** en GTM y, cuando aplique, **Conversiones Mejoradas (Enhanced Conversions)**.
- **WordPress (formularios, clics de WhatsApp, llamadas):**
  - GTM instalado limpio (sin duplicar etiquetas con plugins viejos tipo Site Kit + MonsterInsights + GTM a la vez).
  - Validar siempre en **Tag Assistant / GA4 DebugView** antes de dar una tarea por terminada.
- **Informes simples:**
  - Dashboard en **Looker Studio** conectado directo a GA4 + Google Ads (plantilla reutilizable para los 6 clientes, que se actualiza sola y ahorra horas al mes).

---

## 2. Cómo posicionarte en la llamada

- **Autonomía + orden en Trello:**
  > *"Cuando tomo una tarjeta en Trello, primero audito qué está instalado hoy (Tag Assistant / DebugView), documento el plan en la tarjeta, implemento, pruebo una reserva o formulario real en vivo y dejo captura o evidencia de que la conversión entra bien antes de moverla a listo."*
- **Control por horas:**
  > Llevar registro de horas por tarea/cliente (Clockify/Toggl o directo en Trello) para que tengan visibilidad exacta de cuánto toma cada implementación.
- **Cero fricción con su dev web:**
  > *"Como ya tienen desarrollador en WordPress, yo me coordino directo con él solo si hace falta exponer algún dato en el `dataLayer` o tocar el tema; el resto lo resuelvo desde GTM sin frenarle su trabajo."*

---

## 3. Dos preguntas clave para hacerle al final

1. *"De los 6 clientes actuales, ¿cuál es el que más les urge ordenar primero en enero (algún hotel con Cloudbeds/GoFeels o una cuenta de Google Ads que hoy no esté midiendo bien las conversiones)?"*
2. *"¿Actualmente ya tienen los accesos centralizados (GTM, GA4, Google Ads y paneles de Cloudbeds/GoFeels) o parte del arranque sería ordenar esos accesos?"*
