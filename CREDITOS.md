# Créditos y licencias de terceros

El código de Grano se publica bajo AGPL-3.0-or-later (ver `LICENSE`). Estos materiales de terceros mantienen su propia licencia.

## Datos

| Fuente | Uso en Grano | Licencia o condiciones |
|---|---|---|
| [Open Food Facts](https://world.openfoodfacts.org/) | Búsqueda de productos y códigos de barras (consulta en vivo, no se copia la base) | Base de datos: [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Contenidos: [DbCL](https://opendatacommons.org/licenses/dbcl/1-0/). Sus datos no deben usarse con fines médicos. |
| [AESAN](https://www.aesan.gob.es/): «Base de datos de alimentos y bebidas comercializados en España 2022» | `public/data/aesan/`: nombre, marca y kcal por 100 g, sin modificar | Reutilización permitida según el [aviso legal de AESAN](https://www.aesan.gob.es/aviso-legal), citando la fuente y la fecha. Fuente: AESAN. Última actualización del fichero: 16/07/2026. |
| [USDA FoodData Central](https://fdc.nal.usda.gov/) | Calorías de alimentos genéricos (consulta en vivo) | Dominio público (CC0). |

## Tipografías

Todas bajo la [SIL Open Font License 1.1](https://openfontlicense.org/). El texto completo de cada licencia está junto a los archivos, en `public/fonts/`.

- **Archivo**: Copyright 2020 The Archivo Project Authors.
- **Instrument Serif**: Copyright 2022 The Instrument Serif Project Authors.
- **JetBrains Mono**: Copyright 2020 The JetBrains Mono Project Authors.

## Iconos

- **Iconos de la interfaz** (`public/icons/ui.svg`): pack «FREE» de SunGraphica ([sungraphica.itch.io](https://sungraphica.itch.io/)), más unos pocos propios dibujados en el mismo estilo. Icons: SunGraphica FREE pack, sungraphica.itch.io.

## Servicios

- **Cloudflare Workers y Workers AI**: alojamiento e inteligencia artificial.
- **[barcode-detector](https://www.npmjs.com/package/barcode-detector)** (MIT): se carga desde jsDelivr solo en navegadores sin lector de códigos integrado.
