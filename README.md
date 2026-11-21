# Personal AI

निजी Android app — Kaggle (2×T4) पर चल रहे Cydonia 24B मॉडल से हिंदी में बातचीत।

- `app/` — Flutter Android app (GitHub Actions से APK बनता है)
- `supabase/functions/api/` — सुरक्षित server function (Kaggle जगाना/सुलाना, बातचीत, याददाश्त)
- `kernel/cydonia-server.py` — Kaggle पर चलने वाली script (राज़ placeholders में; असली मान Supabase secrets में)

इस repository में कोई गुप्त key नहीं है।
