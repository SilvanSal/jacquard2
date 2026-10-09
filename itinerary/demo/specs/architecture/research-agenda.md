# Research Agenda: Pantry Pal

| Layer | Options | Question |
|---|---|---|
| recipe-api | TheMealDB, Spoonacular, Edamam | Which free API can search recipes by ingredient, with what limits? |
| data-store | SQLite, JSON file, DuckDB | Safest local store for fewer than 500 rows, never losing data? |
| web-framework | FastAPI + HTMX, Flask, Streamlit | Simplest robust local web UI that AI agents build well? |

Starting points: https://www.themealdb.com/api.php (free tier terms) and https://www.sqlite.org/whentouse.html (is SQLite right for this size?).
