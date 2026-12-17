# Note Dots country data

The assigned ISO 3166-1 alpha-2 code list is the 249 `alpha_2` values in
[pycountry 24.6.1’s Debian iso-codes snapshot](https://raw.githubusercontent.com/pycountry/pycountry/24.6.1/src/pycountry/databases/iso3166-1.json).
The source JSON SHA-256 is `f01b812b57fba9f31ff621bf33e7c7570a01964dbeb5be2167e94decf538c89f`.
Only the assigned codes are reproduced. [ISO permits free use of the codes](https://www.iso.org/iso-3166-country-codes.html).

Territory labels come from [Unicode CLDR 48.0.0](https://github.com/unicode-org/cldr-json/tree/48.0.0/cldr-json/cldr-localenames-full/main).
The checked-in JSON retains just the assigned-code entries in each supported locale. Simplified Chinese uses CLDR `zh`; Traditional Chinese uses `zh-Hant`.
The upstream [Unicode License V3](CLDR-LICENSE) is included here. Names and their locale-aware option order are frozen in the checked-in data. The order was computed by Intl.Collator for each locale using Node 25.8.1, ICU 78.2 and CLDR 48.0, with the ISO code as a tie-breaker. Build time preserves that order and needs no host-specific collation or network dependency.

When updating, compare the complete code set across all eight locales and the SQL membership function before regenerating the routes. Update the independently pinned fixture digest only when ISO assignments have changed and that change has been reviewed.
