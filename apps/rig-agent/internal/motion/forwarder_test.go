// MIT License — Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
package motion

import (
	"encoding/json"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/JBC-SOFTWARE-DEVELOPMENT/openpit/apps/rig-agent/internal/protocol"
)

func listenLoopbackUDP(t *testing.T) (*net.UDPConn, string) {
	t.Helper()
	conn, err := net.ListenUDP("udp", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 0})
	if err != nil {
		t.Fatalf("ListenUDP: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn, conn.LocalAddr().String()
}

func readUDPPacket(t *testing.T, conn *net.UDPConn) string {
	t.Helper()
	if err := conn.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 2048)
	n, _, err := conn.ReadFromUDP(buf)
	if err != nil {
		t.Fatalf("ReadFromUDP: %v", err)
	}
	return string(buf[:n])
}

func TestForwarderJSONAndSafetyPark(t *testing.T) {
	t.Parallel()
	rx, addr := listenLoopbackUDP(t)

	fwd, err := NewForwarder(Config{
		TargetAddr: addr,
		Format:     FormatJSON,
		Intensity:  0.8,
		ParkInPit:  true,
	})
	if err != nil {
		t.Fatalf("NewForwarder: %v", err)
	}
	defer func() { _ = fwd.Close() }()

	// Active driving frame produces non-zero scaled cues.
	if err := fwd.Forward(protocol.TelemetryFrame{
		RigID:       "rig-1",
		Sim:         protocol.SimAC,
		TimestampMs: 1000,
		SpeedKmh:    200,
		RPM:         7500,
		Gear:        4,
		Throttle:    1.0,
		Brake:       0.0,
		Steer:       0.5,
		InPit:       false,
	}); err != nil {
		t.Fatalf("Forward active: %v", err)
	}

	var pkt Packet
	raw := readUDPPacket(t, rx)
	if err := json.Unmarshal([]byte(raw), &pkt); err != nil {
		t.Fatalf("unmarshal active packet: %v (raw=%q)", err, raw)
	}
	if pkt.State != StateActive {
		t.Fatalf("expected active state, got %q", pkt.State)
	}
	if pkt.Pitch <= 0 || pkt.Roll <= 0 || pkt.Yaw <= 0 {
		t.Fatalf("expected positive pitch/roll/yaw cues, got %+v", pkt)
	}

	// Pit lane automatically parks cues to zero when ParkInPit is true.
	if err := fwd.Forward(protocol.TelemetryFrame{
		RigID:       "rig-1",
		Sim:         protocol.SimAC,
		TimestampMs: 2000,
		SpeedKmh:    60,
		RPM:         3000,
		Gear:        1,
		Throttle:    0.5,
		Steer:       0.8,
		InPit:       true,
	}); err != nil {
		t.Fatalf("Forward pit: %v", err)
	}
	rawPit := readUDPPacket(t, rx)
	var pitPkt Packet
	if err := json.Unmarshal([]byte(rawPit), &pitPkt); err != nil {
		t.Fatalf("unmarshal pit packet: %v", err)
	}
	if pitPkt.State != StateParked || pitPkt.Pitch != 0 || pitPkt.Roll != 0 || pitPkt.Heave != 0 || pitPkt.Yaw != 0 {
		t.Fatalf("expected parked zero cues in pit, got %+v", pitPkt)
	}

	// Explicit Park sends zeroed parked packet.
	if err := fwd.Park("rig-1"); err != nil {
		t.Fatalf("Park: %v", err)
	}
	rawPark := readUDPPacket(t, rx)
	var parkPkt Packet
	if err := json.Unmarshal([]byte(rawPark), &parkPkt); err != nil {
		t.Fatalf("unmarshal park packet: %v", err)
	}
	if parkPkt.State != StateParked || parkPkt.Pitch != 0 || parkPkt.Roll != 0 {
		t.Fatalf("expected parked packet, got %+v", parkPkt)
	}
}

func TestForwarderSimToolsFormat(t *testing.T) {
	t.Parallel()
	rx, addr := listenLoopbackUDP(t)

	fwd, err := NewForwarder(Config{
		TargetAddr: addr,
		Format:     FormatSimTools,
		Intensity:  1.0,
	})
	if err != nil {
		t.Fatalf("NewForwarder: %v", err)
	}
	defer func() { _ = fwd.Close() }()

	if err := fwd.Forward(protocol.TelemetryFrame{
		RigID:    "rig-2",
		Sim:      protocol.SimIRacing,
		SpeedKmh: 180.5,
		RPM:      6500,
		Gear:     3,
		Brake:    0.9,
		Steer:    -0.4,
	}); err != nil {
		t.Fatalf("Forward simtools: %v", err)
	}

	line := readUDPPacket(t, rx)
	if !strings.HasPrefix(line, "S180.50,R6500,G3,P-") {
		t.Fatalf("unexpected simtools payload: %q", line)
	}
	if !strings.HasSuffix(line, "\n") {
		t.Fatalf("expected trailing newline in simtools payload: %q", line)
	}
}
