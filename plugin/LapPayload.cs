using System.Text;

namespace RaceRoomTracker.Plugin
{
    /// <summary>Common shape for anything the background uploader can POST to the worker.</summary>
    public interface IUploadPayload
    {
        /// <summary>Worker path, for example /api/laps or /api/races.</summary>
        string Endpoint { get; }

        /// <summary>Short label used in log messages.</summary>
        string LogLabel { get; }

        string ToJson();
    }

    /// <summary>
    /// Exact JSON contract expected by POST /api/laps on the worker.
    /// C# member names intentionally match the wire names to make the contract obvious.
    /// Unknown numeric IDs are 0; an unknown RaceRoom user ID is serialized as 0.
    /// </summary>
    public sealed class LapPayload : IUploadPayload
    {
        public string lapId { get; set; }
        public int trackId { get; set; }
        public int layoutId { get; set; }
        public string trackName { get; set; }
        public string layoutName { get; set; }
        public int carId { get; set; }
        public int carClassId { get; set; }
        public string carName { get; set; }
        public string carClassName { get; set; }
        public int? raceRoomUserId { get; set; }
        public string playerName { get; set; }
        public int lapTimeMs { get; set; }
        public bool isValid { get; set; }
        public string sessionType { get; set; }
        public string gameMode { get; set; }
        public string recordedAt { get; set; }

        public string Endpoint
        {
            get { return "/api/laps"; }
        }

        public string LogLabel
        {
            get { return "lap " + (lapId ?? ""); }
        }

        public string ToJson()
        {
            var sb = new StringBuilder(420);
            sb.Append('{');
            sb.Append("\"lapId\":").Append(Json.String(lapId));
            sb.Append(",\"trackId\":").Append(Json.Number(trackId));
            sb.Append(",\"layoutId\":").Append(Json.Number(layoutId));
            sb.Append(",\"trackName\":").Append(Json.String(trackName));
            sb.Append(",\"layoutName\":").Append(Json.String(layoutName ?? "Unknown layout"));
            sb.Append(",\"carId\":").Append(Json.Number(carId));
            sb.Append(",\"carClassId\":").Append(Json.Number(carClassId));
            sb.Append(",\"carName\":").Append(Json.String(carName));
            sb.Append(",\"carClassName\":").Append(Json.String(carClassName ?? "Unknown class"));
            sb.Append(",\"raceRoomUserId\":").Append(Json.Number(raceRoomUserId.GetValueOrDefault()));
            sb.Append(",\"playerName\":").Append(Json.String(playerName));
            sb.Append(",\"lapTimeMs\":").Append(Json.Number(lapTimeMs));
            sb.Append(",\"isValid\":").Append(Json.Bool(isValid));
            sb.Append(",\"sessionType\":").Append(Json.String(sessionType));
            sb.Append(",\"gameMode\":").Append(Json.String(gameMode ?? "Unknown"));
            sb.Append(",\"recordedAt\":").Append(Json.String(recordedAt));
            sb.Append('}');
            return sb.ToString();
        }
    }
}
