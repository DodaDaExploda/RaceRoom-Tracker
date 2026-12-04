using System.Text;

namespace RaceRoomTracker.Plugin
{
    /// <summary>One driver's own result in a RaceRoom online race.</summary>
    public sealed class RaceDriverResult
    {
        public int raceRoomUserId { get; set; }
        public string playerName { get; set; }
        public int carNumber { get; set; }
        public int carId { get; set; }
        public int carClassId { get; set; }
        public string carName { get; set; }
        public string carClassName { get; set; }
        public int? startPosition { get; set; }
        public int? finishPosition { get; set; }
        public string finishStatus { get; set; }
        public int completedLaps { get; set; }
        public int? bestLapMs { get; set; }
        public int? totalTimeMs { get; set; }
        public int? incidentPoints { get; set; }
        public int? maxIncidentPoints { get; set; }
    }

    /// <summary>
    /// Exact JSON contract expected by POST /api/races on the worker.
    /// One payload is sent by each connected member's plugin for its own result.
    /// The worker consolidates uploads that describe the same race into one post.
    /// </summary>
    public sealed class RaceResultPayload : IUploadPayload
    {
        public string gameMode { get; set; }
        public int trackId { get; set; }
        public int layoutId { get; set; }
        public string trackName { get; set; }
        public string layoutName { get; set; }
        public int sessionLaps { get; set; }
        public string startedAt { get; set; }
        public string finishedAt { get; set; }
        /// <summary>Finish/end-of-observation field fingerprint.</summary>
        public string fieldFingerprint { get; set; }
        /// <summary>Green-start field fingerprint; null when no clean green start was observed.</summary>
        public string startFieldFingerprint { get; set; }
        public int participantCount { get; set; }
        public RaceDriverResult driver { get; set; }

        public string Endpoint
        {
            get { return "/api/races"; }
        }

        public string LogLabel
        {
            get { return "race result"; }
        }

        public string ToJson()
        {
            var sb = new StringBuilder(700);
            sb.Append('{');
            sb.Append("\"gameMode\":").Append(Json.String(gameMode ?? "Unknown"));
            sb.Append(",\"trackId\":").Append(Json.Number(trackId));
            sb.Append(",\"layoutId\":").Append(Json.Number(layoutId));
            sb.Append(",\"trackName\":").Append(Json.String(trackName));
            sb.Append(",\"layoutName\":").Append(Json.String(layoutName ?? "Unknown layout"));
            sb.Append(",\"sessionLaps\":").Append(Json.Number(sessionLaps));
            sb.Append(",\"startedAt\":").Append(Json.String(startedAt));
            sb.Append(",\"finishedAt\":").Append(Json.String(finishedAt));
            sb.Append(",\"fieldFingerprint\":").Append(Json.String(fieldFingerprint));
            sb.Append(",\"startFieldFingerprint\":").Append(Json.StringOrNull(startFieldFingerprint));
            sb.Append(",\"participantCount\":").Append(Json.Number(participantCount));
            sb.Append(",\"driver\":{");

            RaceDriverResult result = driver ?? new RaceDriverResult();
            sb.Append("\"raceRoomUserId\":").Append(Json.Number(result.raceRoomUserId));
            sb.Append(",\"playerName\":").Append(Json.String(result.playerName));
            sb.Append(",\"carNumber\":").Append(Json.Number(result.carNumber));
            sb.Append(",\"carId\":").Append(Json.Number(result.carId));
            sb.Append(",\"carClassId\":").Append(Json.Number(result.carClassId));
            sb.Append(",\"carName\":").Append(Json.String(result.carName ?? ""));
            sb.Append(",\"carClassName\":").Append(Json.String(result.carClassName ?? "Unknown class"));
            sb.Append(",\"startPosition\":").Append(Json.NumberOrNull(result.startPosition));
            sb.Append(",\"finishPosition\":").Append(Json.NumberOrNull(result.finishPosition));
            sb.Append(",\"finishStatus\":").Append(Json.String(result.finishStatus ?? "Unknown"));
            sb.Append(",\"completedLaps\":").Append(Json.Number(result.completedLaps));
            sb.Append(",\"bestLapMs\":").Append(Json.NumberOrNull(result.bestLapMs));
            sb.Append(",\"totalTimeMs\":").Append(Json.NumberOrNull(result.totalTimeMs));
            sb.Append(",\"incidentPoints\":").Append(Json.NumberOrNull(result.incidentPoints));
            sb.Append(",\"maxIncidentPoints\":").Append(Json.NumberOrNull(result.maxIncidentPoints));

            sb.Append("}}");
            return sb.ToString();
        }
    }
}
