/* Analysis of real OpenRouter /api/v1/models data (no key needed). */
const https = require('https');

https
  .get('https://openrouter.ai/api/v1/models', (res) => {
    let raw = '';
    res.on('data', (c) => (raw += c));
    res.on('end', () => {
      const { data } = JSON.parse(raw);
      console.log('TOTAL MODELS:', data.length);

      const img = data.filter((m) => (m.architecture?.output_modalities ?? []).includes('image'));
      const vid = data.filter((m) => (m.architecture?.output_modalities ?? []).includes('video'));
      console.log('\nIMAGE-OUTPUT MODELS:', img.length);
      console.log('VIDEO-OUTPUT MODELS:', vid.length);
      console.log('VIDEO IDS:', vid.map((m) => m.id).join(', '));

      console.log('\n--- Sample image models (id | modality | in | out | pricing) ---');
      for (const m of img.slice(0, 12)) {
        console.log(
          m.id,
          '|', m.architecture?.modality,
          '|', JSON.stringify(m.architecture?.input_modalities),
          '|', JSON.stringify(m.architecture?.output_modalities),
          '|', JSON.stringify(m.pricing),
        );
      }

      console.log('\n--- Distinct input_modalities among image models ---');
      const inSets = new Map();
      for (const m of img) {
        const k = JSON.stringify(m.architecture?.input_modalities ?? null);
        inSets.set(k, (inSets.get(k) ?? 0) + 1);
      }
      for (const [k, v] of inSets) console.log(v, 'x', k);

      console.log('\n--- Distinct modality strings among image models ---');
      const modSets = new Map();
      for (const m of img) {
        const k = m.architecture?.modality ?? 'null';
        modSets.set(k, (modSets.get(k) ?? 0) + 1);
      }
      for (const [k, v] of modSets) console.log(v, 'x', k);

      console.log('\n--- Pricing semantics: models with image price ---');
      const withImgPrice = img.filter((m) => m.pricing?.image && m.pricing.image !== '0');
      console.log('count:', withImgPrice.length);
      for (const m of withImgPrice.slice(0, 8)) {
        console.log(m.id, 'image=', m.pricing.image, 'prompt=', m.pricing.prompt, 'completion=', m.pricing.completion, 'request=', m.pricing.request ?? '-');
      }

      console.log('\n--- Sample video model full pricing + params ---');
      for (const m of vid.slice(0, 4)) {
        console.log(m.id, JSON.stringify(m.pricing));
        console.log('   params:', JSON.stringify(m.supported_parameters));
        console.log('   desc:', (m.description ?? '').slice(0, 220));
      }

      console.log('\n--- supported_parameters among image models (distinct) ---');
      const paramSets = new Map();
      for (const m of img) {
        for (const p of m.supported_parameters ?? []) paramSets.set(p, (paramSets.get(p) ?? 0) + 1);
      }
      console.log([...paramSets.entries()].map(([p, c]) => `${p}(${c})`).join(' '));

      console.log('\n--- Do any image models mention resolutions/sizes in description? ---');
      let withRes = 0;
      for (const m of img) {
        const d = (m.description ?? '').toLowerCase();
        if (/\d{3,4}\s*(x|×)\s*\d{3,4}|1024|2048|megapixel|4k|2k|hd/i.test(d)) withRes++;
      }
      console.log('image models whose description mentions a size:', withRes, '/', img.length);
      for (const m of img.filter((m) => /\d{3,4}\s*(x|×)\s*\d{3,4}/i.test(m.description ?? '')).slice(0, 5)) {
        const match = m.description.match(/[^.]*\d{3,4}\s*(?:x|×)\s*\d{3,4}[^.]*/i);
        console.log('-', m.id, '::', match ? match[0].slice(0, 160) : '');
      }

      console.log('\n--- Image models with supported_voices or default_parameters? ---');
      console.log('with voices:', img.filter((m) => m.supported_voices).length);

      console.log('\n--- aspect ratio mentions in image model descriptions ---');
      let withAr = 0;
      for (const m of img) {
        if (/\b(1:1|16:9|9:16|4:3|3:4|3:2|2:3|21:9|4:5|5:4)\b/.test(m.description ?? '')) withAr++;
      }
      console.log('mention aspect ratios:', withAr, '/', img.length);
    });
  })
  .on('error', (e) => console.error('FETCH ERROR', e.message));
