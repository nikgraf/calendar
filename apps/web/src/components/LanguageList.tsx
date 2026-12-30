// Qwen3.5, “Multilingual Support” at https://qwen.ai/blog?id=qwen3.5.
// The 201 entries include 12 varieties of Arabic and 3 forms of Chinese.
const byInitial = {
  A: 'Afrikaans, Ahirani, Akan, Amharic, Arabic (Algerian, Egyptian, Gulf, Levantine, Libyan, Mesopotamian, Moroccan, Najdi, Standard, Sudanese, Ta’izzi-Adeni, Tunisian), Armenian, Assamese, Asturian, Awadhi, Ayacucho Quechua',
  B: 'Bagheli, Bagri, Balinese, Bambara, Banjar, Bashkir, Basque, Belarusian, Bengali, Bhojpuri, Bosnian, Braj, Buginese, Bulgarian, Bundeli, Burmese',
  C: 'Catalan, Cebuano, Central Aymara, Central Kurdish, Chhattisgarhi, Chinese (Cantonese, Simplified Chinese, Traditional Chinese), Chokwe, Crimean Tatar, Croatian, Czech',
  D: 'Danish, Dari, Dhundari, Dutch',
  E: 'Eastern Yiddish, English, Estonian, Ewe',
  F: 'Faroese, Fijian, Finnish, Fon, French, Friulian',
  G: 'Galician, Georgian, German, Greek, Guarani, Gujarati',
  H: 'Haitian, Halh Mongolian, Hausa, Hawaiian, Hebrew, Hindi, Hungarian',
  I: 'Icelandic, Igbo, Iloko, Indonesian, Irish, Italian',
  J: 'Japanese, Javanese',
  K: 'Kabiyè, Kabuverdianu, Kabyle, Kannada, Kashmiri, Kazakh, Khmer, Kikuyu, Kinyarwanda, Kongo, Korean, Kumaoni, Kyrgyz',
  L: 'Lao, Latgalian, Latvian, Ligurian, Limburgish, Lingala, Lithuanian, Lombard, Luba-Kasai, Luganda, Luxembourgish',
  M: 'Macedonian, Magahi, Maithili, Malagasy, Malay, Malayalam, Maltese, Maori, Marathi, Marwari, Mauritian Creole, Meadow Mari, Meitei, Minangkabau, Mossi',
  N: 'Nagamese, Nepali, Nigerian Fulfulde, Nigerian Pidgin, North Azerbaijani, Northern Kurdish, Northern Sotho, Northern Uzbek, Norwegian Bokmål, Norwegian Nynorsk, Nuer, Nyanja',
  O: 'Occitan, Oriya',
  P: 'Pangasinan, Papiamento, Persian, Plateau Malagasy, Polish, Portuguese, Punjabi',
  R: 'Romanian, Rundi, Russian',
  S: 'Samoan, Sango, Sanskrit, Sardinian, Scottish Gaelic, Serbian, Shan, Shona, Sicilian, Silesian, Sindhi, Sinhala, Slovak, Slovenian, Somali, Southern Pashto, Southern Sotho, Southwestern Dinka, Spanish, Standard Tibetan, Sundanese, Swahili, Swati, Swedish',
  T: 'Tagalog, Tajik, Tamil, Tatar, Telugu, Thai, Tigrinya, Tok Pisin, Tosk Albanian, Tsonga, Tswana, Tulu, Tumbuka, Turkish, Turkmen, Twi',
  U: 'Ukrainian, Umbundu, Urdu, Uyghur',
  V: 'Venda, Venetian, Vietnamese',
  W: 'Waray (Philippines), Welsh, West Central Oromo, Wolof',
  X: 'Xhosa',
  Y: 'Yoruba',
  Z: 'Zulu',
};

// The union of Cohere and Parakeet in packages/ai/src/parakeetModel.ts.
// All 30 languages already appear in Qwen's list above.
const speechLanguages =
  'Arabic, Bulgarian, Chinese, Croatian, Czech, Danish, Dutch, English, Estonian, Finnish, French, German, Greek, Hungarian, Italian, Japanese, Korean, Latvian, Lithuanian, Maltese, Polish, Portuguese, Romanian, Russian, Slovak, Slovenian, Spanish, Swedish, Ukrainian, Vietnamese';

export function LanguageList() {
  return (
    <details className="min-w-0 basis-full">
      <summary className="cursor-pointer py-2 font-semibold marker:text-ink-secondary">
        All 201 languages and dialects
      </summary>
      <div className="mt-4 flex flex-wrap gap-x-20 gap-y-4 rounded-popover border border-hairline bg-surface p-6 text-[15px]">
        <div className="min-w-0 flex-[1_1_340px]">
          <h3 className="mb-2 font-semibold">Dictating an event</h3>
          <p className="text-ink-secondary">
            Check Settings › Dictation › Language in Maytide to see which languages Apple’s speech
            recognition offers on your device. The optional speech models can double-check each
            phrase, but they don’t add languages. On macOS 27.2, for example, Apple’s recognizer
            supports 9 of the 30 languages these models cover.
          </p>
        </div>
        <div className="min-w-0 flex-[1_1_340px]">
          <h3 className="mb-2 font-semibold">30 languages across our optional speech models</h3>
          <p className="text-ink-secondary">{speechLanguages}</p>
        </div>
      </div>
      <h3 className="mt-8 mb-2 font-semibold">Typing an event</h3>
      <p className="mb-6 text-[15px] text-ink-secondary">
        Maytide’s Assistant uses a fine-tuned version of Qwen3.5. Its 201 languages and dialects
        include all 30 languages above.
      </p>
      <dl className="gap-10 text-[15px] sm:columns-2 lg:columns-3">
        {Object.entries(byInitial).map(([letter, names]) => (
          <div className="flex break-inside-avoid gap-3 pb-4" key={letter}>
            <dt className="w-5 shrink-0 font-semibold">{letter}</dt>
            <dd className="text-ink-secondary">{names}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
