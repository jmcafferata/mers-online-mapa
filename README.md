# MERS Online

Mapa satelital con rodeos arrastrables, ubicados solo por GPS (sin asignar a lotes).

- **Capas**: Esri, Google, Sentinel-2 (color natural, NDVI, falso color, humedad) con selector de fecha ◀ ▶, y contorno de lotes como referencia (apagado por defecto).
- **Rodeos**: arrastrar para mover; tocar para editar nombre, cabezas, color y notas, o ubicarlo en tu GPS actual. `＋ Rodeo` crea uno en el centro del mapa.

## Publicación

- **GitHub Pages** (estático): https://jmcafferata.github.io/mers-online-mapa/ — sin `api/`, quedan Esri/Google y los rodeos se guardan en el navegador. La app detecta la falta de backend y oculta Sentinel-2.
- **Vercel** (con `api/`): habilita Sentinel-2 y el guardado compartido.

## Desarrollo

```
npm install
npm run dev   # http://localhost:3333
```

## Persistencia de rodeos

- Sin `DATABASE_URL`: se guardan en `localStorage` del navegador (parten de `data/rodeos.seed.json`).
- Con `DATABASE_URL` (Neon): se comparten entre dispositivos vía `api/rodeos.js`, que crea la tabla `rodeos` y la siembra con `data/rodeos.seed.json` la primera vez. `EDIT_KEY` opcional protege las escrituras.

Imágenes Sentinel: requieren `SH_CLIENT_ID` y `SH_CLIENT_SECRET`. Ver `.env.example`.
