-- A box stays on the sound card it plays out of.
--
-- WirePlumber chooses the sound card a box plays out of (`default.audio.sink`). Left to itself
-- it chooses again whenever a card comes or goes, and a second card plugged in could take the
-- sound away from the one on air. So the card it chose is written down as the one a person
-- chose (`default.configured.audio.sink`), and WirePlumber keeps to a chosen card for as long
-- as that card is there. Only when it is pulled out or dies does another card take over, and
-- that one is then the card the box stays on, also when the first comes back.
--
-- Only a sound card is written down: the silent sink a box plays into while it has no card
-- never is, or a card plugged in afterwards would never be played out of. Nothing is kept
-- across a start of the sound server (`hooks.default-nodes.state` is off): each start chooses
-- afresh.

log = Log.open_topic ("s-tinbox")

SimpleEventHook {
  name = "tinbox/keep-the-card",
  interests = {
    EventInterest {
      Constraint { "event.type", "=", "metadata-changed" },
      Constraint { "metadata.name", "=", "default" },
      Constraint { "event.subject.key", "=", "default.audio.sink" },
    },
  },
  execute = function (event)
    local props = event:get_properties ()
    local value = props ["event.subject.value"]
    if value == nil then
      return
    end
    local playing = Json.Raw (value):parse () ["name"]
    if playing == nil or not playing:find ("^alsa_output%.") then
      return
    end

    local om = event:get_source ():call ("get-object-manager", "metadata")
    local metadata = om:lookup { Constraint { "metadata.name", "=", "default" } }
    if metadata == nil then
      return
    end
    local chosen = metadata:find (0, "default.configured.audio.sink")
    if chosen ~= nil and Json.Raw (chosen):parse () ["name"] == playing then
      return
    end

    log:notice ("the box stays on " .. playing)
    metadata:set (0, "default.configured.audio.sink", "Spa:String:JSON",
        Json.Object { ["name"] = playing }:to_string ())
  end
}:register ()
