use serde::{Deserialize, Serialize};

/// Supported ASME BPVC Section VIII, Division 2 editions for explicit code citation provenance.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AsmeViii2Edition {
    Ed2021,
    Ed2023,
    Ed2025,
}

impl AsmeViii2Edition {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Ed2021 => "ASME BPVC VIII-2 (2021)",
            Self::Ed2023 => "ASME BPVC VIII-2 (2023)",
            Self::Ed2025 => "ASME BPVC VIII-2 (2025)",
        }
    }
}

/// Source-cited material allowable record (ASME Section II Part D) with zero implicit fallbacks.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct CitedAllowableRecord {
    pub material_spec: Option<String>,
    pub grade: Option<String>,
    pub product_form: Option<String>,
    pub temperature_c: Option<f64>,
    pub basic_allowable_pa: Option<f64>,
    pub source_citation: Option<String>,
}
