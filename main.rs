use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize)]
struct OpenSkyResponse {
    time: Option<i64>,
    states: Option<Vec<serde_json::Value>>,
}

#[tauri::command]
async fn get_flights(
    lamin: f64,
    lomin: f64,
    lamax: f64,
    lomax: f64,
) -> Result<OpenSkyResponse, String> {
    let client = reqwest::Client::builder()
        .user_agent("AirspaceATC/1.0 (local enthusiast radar display)")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let response = client
        .get("https://opensky-network.org/api/states/all")
        .query(&[
            ("lamin", lamin),
            ("lomin", lomin),
            ("lamax", lamax),
            ("lomax", lomax),
        ])
        .send()
        .await
        .map_err(|e| format!("OpenSky request failed: {e}"))?;

    if !response.status().is_success() {
        return Err(format!("OpenSky returned HTTP {}. Public API limits or temporary outages may apply.", response.status()));
    }

    response.json::<OpenSkyResponse>().await.map_err(|e| format!("Could not parse OpenSky response: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_flights])
        .run(tauri::generate_context!())
        .expect("error while running Airspace ATC");
}

fn main() { run(); }
