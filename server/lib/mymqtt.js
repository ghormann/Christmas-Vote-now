const mqtt = require("mqtt");
const moment = require("moment");
const fs = require("fs");
const datamodel = require("../model/datamodel.js");
const session = require("../lib/session.js");
const myUtils = require("../lib/myUtils.js");

const master_config = {
  send_enabled: false,
  playGoodNight: false,
};
var normalNames = [];
var lowNames = [];
var readyNames = [];
var client = undefined;
var callbacks = [];
var last_nameGen = moment().subtract(1, "day").toDate();

// Votes added from the admin panel are reported to stats with this source,
// so they can be told apart from real visitors.
const ADMIN_SOURCE = "Admin";
const ADMIN_MAX_VOTES = 100;

// Parses {"id": n, "count": n} from an admin vote topic.
// Returns null (and logs) when the payload is unusable.
function parseAdminVoteRequest(message) {
  let data;
  try {
    data = JSON.parse(message.toString());
  } catch (e) {
    console.log("Admin vote: invalid JSON", message.toString());
    return null;
  }
  let id = parseInt(data.id);
  let count = parseInt(data.count);
  if (!Number.isFinite(id) || !Number.isFinite(count) || count < 1) {
    console.log("Admin vote: invalid request", data);
    return null;
  }
  return { id: id, count: Math.min(count, ADMIN_MAX_VOTES) };
}

var handlers = [
  {
    topic: "/christmas/nameQueue",
    callback: function (topic, message) {
      datamodel.health.lastNameMqtt = moment().toDate();
      let data = JSON.parse(message.toString());
      normalNames = data.normal;
      lowNames = data.low;
      readyNames = data.ready;
      datamodel.current.nameStatus = data.status;
      if (data.status === "GENERATING") {
        last_nameGen = Date.now();
        datamodel.health.lastnameGenereate = moment().toDate();
      }
      updateNames(true);
    },
  },
  {
    topic: "/christmas/scheduler/status",
    callback: function (topic, message) {
      let status = JSON.parse(message.toString());
      datamodel.schedulerStatus = status;
      datamodel.current.isDisplayHours = datamodel.schedulerStatus.isDisplayHours;
      datamodel.health.lastSchedulerDate = moment().toDate();
      datamodel.health.lastnamePlay = status.lastNamePlay;
      datamodel.health.lastnameGenereate = status.lastNameGen;
      datamodel.current.isShortList = status.shortList;
      datamodel.current.debug = status.debug; // Scheduler should be the master
      datamodel.current.enabled = status.enabled; // Scheduler should be the master
    },
  },
  {
    topic: "/christmas/scheduler/name_estimate",
    callback: function (topic, message) {
      let estimates = JSON.parse(message.toString());
      datamodel.nameEstimates = estimates;
    },
  },
  {
    topic: "/christmas/snowman/status",
    callback: function (topic, message) {
      let data = JSON.parse(message.toString());
      data.available.forEach(function (newWho) {
        let found = false;
        datamodel.snowmenQueue.forEach(function (oldWho) {
          if (oldWho.id === newWho.id) {
            found = true;
            oldWho.name = newWho.name;
          }
        });
        if (!found) {
          newWho.votes = 0;
          console.log("Creating", newWho);
          datamodel.snowmenQueue.push(newWho);
        }
      });

      if (datamodel.current.snowman != data.current) {
        datamodel.current.snowman = data.current;
      }
      if (data.reset) {
        console.log("Reset snowman votes");
        myUtils.clearSnowmanVotes();
        session.clearVotesForSnowmen();
        // Push the zeroed counts so clients drop their "My vote" highlight.
        fireCallbacks();
      }
    },
  },
  {
    topic: "/christmas/scheduler/all_playlist",
    callback: function (topic, message) {
      let songs = JSON.parse(message.toString());
      songs.forEach(function (newSong) {
        let found = false;
        datamodel.songs.forEach(function (oldSong) {
          if (oldSong.playlist === newSong.name) {
            found = true;
            oldSong.title = newSong.desc;
            oldSong.shortlist = newSong.shortlist;
            oldSong.multiplier = newSong.multiplier ?? 1.0;
            oldSong.duration = newSong.playlistInfo.total_duration
          }
        });
        if (!found) {
          // Need to add
          let song = createNewSong();
          song.title = newSong.desc;
          song.shortlist = newSong.shortlist;
          song.multiplier = newSong.multiplier ?? 1.0;
          song.playlist = newSong.name;
          song.duration = newSong.playlistInfo.total_duration
          myUtils.sortSongs();
          datamodel.songs.push(song);
        }
      });
    },
  },
  {
    topic: "/christmas/clock",
    callback: function (topic, message) {
      let data = parseInt(message.toString());
      datamodel.clock.time = data;
    },
  },
  {
    topic: "/christmas/todayPower",
    callback: function (topic, message) {
      let data = JSON.parse(message.toString());
      datamodel.powerStats = data;
      datamodel.health.lastPowerStats = moment().toDate();
    },
  },
  {
    topic: "/christmas/vote/stats",
    callback: function (topic, message) {
      let data = JSON.parse(message.toString());
      datamodel.stats = data;
      datamodel.health.lastStats = moment().toDate();
      addSongnameToVotes();
      addSongnameToSongs();
    },
  },
  {
    topic: "/christmas/vote/setShortList",
    callback: function (topic, message) {
      let data = message.toString();
      if (data.toUpperCase() === "TRUE") {
        datamodel.current.isShortList = true;
      }
      if (data.toUpperCase() === "FALSE") {
        datamodel.current.isShortList = false;
      }
      myUtils.addRandomVotes(); // Reset votes
      console.log(
        "Changing isShortList to ",
        datamodel.current.isShortList,
        " because of ",
        data
      );
    },
  },
  {
    // Admin panel (christmasnamechecker) adding votes to a song.
    // Payload: {"id": <song id>, "count": <votes to add>}
    topic: "/christmas/vote/admin/addVotes",
    callback: function (topic, message) {
      let req = parseAdminVoteRequest(message);
      if (!req) {
        return;
      }
      let song = datamodel.songs.find((s) => s.id == req.id);
      if (!song) {
        console.log("Admin addVotes: unknown song id", req.id);
        return;
      }
      song.votes += req.count;
      myUtils.sortSongs();
      for (let i = 0; i < req.count; i++) {
        sendVote(song, ADMIN_SOURCE);
      }
      console.log("Admin added", req.count, "votes to", song.title, "now", song.votes);
      fireCallbacks();
    },
  },
  {
    // Admin panel (christmasnamechecker) adding votes to a snowman.
    // Payload: {"id": <snowman id>, "count": <votes to add>}
    topic: "/christmas/vote/admin/addSnowmanVotes",
    callback: function (topic, message) {
      let req = parseAdminVoteRequest(message);
      if (!req) {
        return;
      }
      let who = datamodel.snowmenQueue.find((s) => s.id == req.id);
      if (!who) {
        console.log("Admin addSnowmanVotes: unknown snowman id", req.id);
        return;
      }
      who.votes += req.count;
      myUtils.sortSnowmen();
      for (let i = 0; i < req.count; i++) {
        sendSnowmanVote(who.id, ADMIN_SOURCE);
      }
      console.log("Admin added", req.count, "votes to snowman", who.name, "now", who.votes);
      fireCallbacks();
    },
  },
  {
    topic: "/christmas/vote/debug",
    callback: function (topic, message) {
      let data = message.toString();
      if (data.toUpperCase() === "TRUE") {
        datamodel.current.debug = true;
      }
      if (data.toUpperCase() === "FALSE") {
        datamodel.current.debug = false;
      }
      console.log(
        "Changing debug to ",
        datamodel.current.debug,
        " because of ",
        data
      );
    },
  },
  {
    topic: "/christmas/falcon/player/fpp2/playlist_details",
    callback: function (topic, message) {
      let data = JSON.parse(message.toString());
      datamodel.health.lastFppDate = moment().toDate();
      datamodel.current.status = data.status;
      datamodel.current.title = "Unknown";
      datamodel.current.secondsTotal = -1;
      datamodel.current.secondsRemaining = -1;
      if (data.status != "idle") {
        datamodel.health.idleDate = moment().toDate();
      }
      if ("activePlaylists" in data) {
        // Convert playlist to nice name
        // and set vote count if currently playing
        data.activePlaylists.forEach(function (e) {
          datamodel.current.title = e.description;
          datamodel.songs.forEach(function (s) {
            if (e.name === s.playlist) {
              datamodel.current.title = s.title;
              if (s.votes > 7) {
                session.clearVotesForSong(s.id);
                s.votes = 7; // <10 not displayed
                myUtils.sortSongs();
              }
            }
          });

          if ("currentItems" in e) {
            e.currentItems.forEach(function (i) {
              datamodel.current.secondsRemaining = i.secondsRemaining;
              datamodel.current.secondsTotal = i.secondsTotal;
            });
          }
        });
      }
      fireCallbacks();
    },
  },
  {
    topic: "car-counter/#",
    callback: function (topic, message) {
      let data = JSON.parse(message.toString());
      datamodel.cars.details[data.camera] = {
        count: data.count,
        processing_seconds: data.processing_seconds,
      };
      updateTotalCars();
    },
  },
];

/*
 * creates template for now Song record.
 */
function createNewSong() {
  let id = 0;
  datamodel.songs.forEach(function (s) {
    s.votes = s.votes + 1;
    if (s.id > id) {
      id = s.id;
    }
  });

  id = id + 1;
  return {
    id: id,
    title: "Unknown",
    votes: myUtils.getSongCutoff(),
    duration: 0,
    shortlist: false,
    multiplier: 1.0,
    playlist: "Unknown",
  };
}

function requestSongList() {
  // If songs are not here, schedule another check.
  if (datamodel.songs.length == 0) {
    console.log("WARNING: No avaiable songs");
    setTimeout(requestSongList, 1500);
  }
  let topic = "/christmas/scheduler/requestSongs";
  let msg = "1";
  client.publish(topic, msg, function (err) {
    if (err) {
      console.log("Unalbe to publish Reqeust for new SOngs");
    }
  });
}

function sendSnowmanVote(id, session) {
  let topic = "/christmas/snowmanvote/add";
  let msg = JSON.stringify({
    id: id,
    name: myUtils.findSnowmanName(id),
    source: session,
  });
  // QoS 1 so the broker holds votes while the stats collector restarts
  client.publish(topic, msg, { qos: 1 }, function (err) {
    if (err) {
      console.log("Error Publishing to " + topic);
      console.log(err);
    }
  });

}

function sendVote(song, session) {
  let topic = "/christmas/vote/add";
  let msg = JSON.stringify({
    id: song.id,
    playlist: song.playlist,
    source: session,
  });
  // QoS 1 so the broker holds votes while the stats collector restarts
  client.publish(topic, msg, { qos: 1 }, function (err) {
    if (err) {
      console.log("Error Publishing to " + topic);
      console.log(err);
    }
  });
}

function sendSongQueue() {
  let topic = "/christmas/vote/songQueue";
  let msg = JSON.stringify(datamodel.songs);

  client.publish(topic, msg, function (err) {
    if (err) {
      console.log("Error Publishing SongQueue to " + topic);
      console.log(err);
    }
  });
}

function sendSnowmenQueue() {
  let topic = "/christmas/vote/snowmenQueue";
  let msg = JSON.stringify(datamodel.snowmenQueue);

  client.publish(topic, msg, function (err) {
    if (err) {
      console.log("Error Publishing snowmenQueue to " + topic);
      console.log(err);
    }
  });
}

function sendName(name) {
  console.log("Adding name to the queue " + name);
  let topic = "/christmas/personsName";
  client.publish(topic, name, function (err) {
    if (err) {
      console.log("Error Publishing to " + topic);
      console.log(err);
    }
  });
}

function sendVisitors(connected) {
  let topic = "/christmas/vote/visitors";
  let msg = JSON.stringify({ connected: connected });
  client.publish(topic, msg, function (err) {
    if (err) {
      console.log("Error Publishing to " + topic);
      console.log(err);
    }
  });
}

function addCallback(c) {
  callbacks.push(c);
}

function updateNames(doBroadcast) {
  var allNames = [];
  var id = 1;

  readyNames.forEach(function (n) {
    allNames.push({
      id: id,
      name: n.name,
      ts: n.ts,
      type: "READY",
    });
    id += 1;
  });

  normalNames.forEach(function (n) {
    allNames.push({
      id: id,
      name: n.name,
      ts: n.ts,
      type: "NORMAL",
    });
    id += 1;
  });

  lowNames.forEach(function (n) {
    allNames.push({
      id: id,
      name: n.name,
      ts: n.ts,
      type: "LOW",
    });
    id += 1;
  });

  datamodel.nameQueue = allNames;
  // fire callbacks
  if (doBroadcast) {
    fireCallbacks();
  }
}

function fireCallbacks() {
  callbacks.forEach(function (c) {
    c(datamodel);
  });
}

function updateTotalCars() {
  let total = 0;
  Object.values(datamodel.cars.details).forEach(function (d) {
    total += d.count;
  });
  datamodel.cars["total-cars"] = total;
}

function topicMatches(filter, topic) {
  let filterParts = filter.split("/");
  let topicParts = topic.split("/");
  for (let i = 0; i < filterParts.length; i++) {
    let fp = filterParts[i];
    if (fp === "#") {
      return true;
    }
    if (fp === "+") {
      if (i >= topicParts.length) {
        return false;
      }
      continue;
    }
    if (fp !== topicParts[i]) {
      return false;
    }
  }
  return filterParts.length === topicParts.length;
}

function init() {
  let rawdata = fs.readFileSync("greglights_config.json");
  let config = JSON.parse(rawdata);
  //let CA = [fs.readFileSync(config["ca_file"])];
  master_config.send_enabled = config["send_enabled"];

  datamodel.health.idleDate = moment().toDate();
  datamodel.health.lastFppDate = datamodel.health.idleDate;
  datamodel.health.lastNameMqtt = datamodel.health.idleDate;
  datamodel.health.lastnameGenereate = datamodel.health.idleDate;
  datamodel.health.lastnamePlay = datamodel.health.idleDate;

  let options = {
    host: config["host"],
    port: config["port"],
    username: config["username"],
    password: config["password"],
    //protocol: "mqtts",
    protocol: "mqtt",
    //ca: CA,
    clientId: "vote_" + Math.random().toString(16).substr(2, 8),
    //secureProtocol: "TLSv1_2_method",
    protocolId: "MQIsdp",
    protocolVersion: 3,
  };

  setInterval(sendSongQueue, 2000);
  setInterval(sendSnowmenQueue, 2000);

  client = mqtt.connect(options);
  client.on("connect", function () {
    console.log("MQTT Connect");
    handlers.forEach(function (h) {
      client.subscribe(h.topic, function (err) {
        if (err) {
          console.log("Failed to subscribe to ", h.topic);
        }
      });
    });
    // Request song list
    requestSongList();
  });

  client.on("message", function (topic, message) {
    let handled = false;
    handlers.forEach(function (h) {
      if (topicMatches(h.topic, topic)) {
        h.callback(topic, message);
        handled = true;
      }
    });
    if (!handled) {
      console.log("Warning: Unabled MQTT topic: ", topic);
    }
  });
}

function addSongnameToVotes() {
  let songByPlaylist = {};
  datamodel.songs.forEach(function (s) {
    songByPlaylist[s.playlist] = s.title;
  });

  datamodel.stats.topSongs_15min.forEach(function (i) {
    i.title = songByPlaylist[i.playlist];
  });
  datamodel.stats.topSongs_1hr.forEach(function (i) {
    i.title = songByPlaylist[i.playlist];
  });
  datamodel.stats.topSongs_24hr.forEach(function (i) {
    i.title = songByPlaylist[i.playlist];
  });
  datamodel.stats.topSongs_year.forEach(function (i) {
    i.title = songByPlaylist[i.playlist];
  });
  datamodel.stats.songPower_1hr.forEach(function (i) {
    i.title = songByPlaylist[i.song];
  });
  datamodel.stats.songPower_24hr.forEach(function (i) {
    i.title = songByPlaylist[i.song];
  });
}

function addSongnameToSongs() {
  let songByPlaylist = {};
  datamodel.songs.forEach(function (s) {
    songByPlaylist[s.playlist] = s.title;
  });
  

  datamodel.stats.topPlayedSongs_year.forEach(function (i) {
    if (i.name in songByPlaylist) {
      i.title = songByPlaylist[i.name];
    } else {
      i.title = "Unknown";
    }
  });
  datamodel.stats.topPlayedSongs_1hr.forEach(function (i) {
    if (i.name in songByPlaylist) {
      i.title = songByPlaylist[i.name];
    } else {
      i.title = "Unknown";
    }
  });
  datamodel.stats.topPlayedSongs_24hr.forEach(function (i) {
    if (i.name in songByPlaylist) {
      i.title = songByPlaylist[i.name];
    } else {
      i.title = "Unknown";
    }
  });
}

module.exports.init = init;
module.exports.addCallback = addCallback;
module.exports.sendVote = sendVote;
module.exports.sendSongQueue = sendSongQueue;
module.exports.sendSnowmanVote = sendSnowmanVote;
module.exports.sendVisitors = sendVisitors;
