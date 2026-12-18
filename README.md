# POS with Validated Sales Insights

A web POS (Point of Sale) system for small retail shops, with an Insights page that suggests restocks, promotions and bundles from the shop's own sales. Each suggestion is tested against the sales data before the owner sees it, so only suggestions with statistical support reach the screen.

## What it does

- Sales till with a cart, receipts and a mobile layout
- Products, categories, prices and costs
- Transaction history
- Several shops in one system, each seeing only its own data
- Insights: suggestions from Google's Gemini API, checked by a Python validation service (Mann-Whitney U and chi-square tests, p below 0.05), refined over 4 rounds

## Stack

- Next.js 14 and React 18
- PostgreSQL on Supabase, with row level security on all tables
- Sign-in with JWT (JSON Web Token) and bcrypt password hashing
- Validation service: Python, Flask, pandas, SciPy, statsmodels
- Hosted on Render

## Run it

    npm install
    cp .env.example .env.local    # fill in DATABASE_URL and the other values
    npm run dev

Run the SQL files in `sql/` in order to create the tables. The validation service runs from `validation-service/`.

BSIT capstone project, Polytechnic University of the Philippines, Parañaque Campus.
