import Foundation
import Network
import XCTest

/// A disposable HTTP provider on an ephemeral 127.0.0.1 port.
///
/// Debug simulator builds of Nova send provider traffic here when the test
/// passes the port in `NOVA_WEB_TEST_PORT` or `NOVA_AI_TEST_PORT`. Each test
/// decides how to answer every request, including holding a reply back.
final class LoopbackProvider {
    struct Request {
        let line: String
        let headers: [String: String]
        let body: Data

        var path: String { line.split(separator: " ").dropFirst().first.map(String.init) ?? "" }
        var query: String? {
            URLComponents(string: path)?.queryItems?.first { $0.name == "q" }?.value
        }
        var json: [String: Any]? {
            (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
        }
    }

    final class Reply {
        private let connection: NWConnection
        init(_ connection: NWConnection) { self.connection = connection }

        func send(status: Int = 200, json: String) {
            let reason = status == 200 ? "OK" : "Error"
            let head = "HTTP/1.1 \(status) \(reason)\r\nContent-Type: application/json\r\n" +
                "Content-Length: \(json.utf8.count)\r\nConnection: close\r\n\r\n"
            connection.send(content: Data((head + json).utf8), completion: .contentProcessed { [connection] _ in
                connection.cancel()
            })
        }
    }

    private let listener: NWListener
    private let handle: (Request, Reply) -> Void
    private(set) var requests: [Request] = []

    init(_ handle: @escaping (Request, Reply) -> Void) throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        self.handle = handle
    }

    /// Starts listening and returns the port to pass to the app.
    func start(testCase: XCTestCase) -> String {
        let ready = testCase.expectation(description: "Loopback provider listening")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        listener.newConnectionHandler = { [weak self] connection in
            connection.start(queue: .main)
            self?.read(connection, buffer: Data())
        }
        listener.start(queue: .main)
        testCase.wait(for: [ready], timeout: 5)
        return String(listener.port?.rawValue ?? 0)
    }

    func stop() { listener.cancel() }

    private func read(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, complete, error in
            guard let self else { return }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let request = Self.parse(buffer) {
                self.requests.append(request)
                self.handle(request, Reply(connection))
            } else if complete || error != nil {
                connection.cancel()
            } else {
                self.read(connection, buffer: buffer)
            }
        }
    }

    private static func parse(_ data: Data) -> Request? {
        guard let split = data.range(of: Data("\r\n\r\n".utf8)) else { return nil }
        let lines = String(decoding: data[..<split.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        let body = data[split.upperBound...]
        guard body.count >= Int(headers["content-length"] ?? "0") ?? 0 else { return nil }
        return Request(line: lines.first ?? "", headers: headers, body: Data(body))
    }
}
