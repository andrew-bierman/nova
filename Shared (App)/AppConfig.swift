//
//  AppConfig.swift
//  Nova
//
//  Centralized configuration loaded from config.json
//

import Foundation

struct AppConfig: Codable {
    let app: AppInfo
    let urls: URLs
    let appStore: AppStore
    let screenshots: Screenshots
    let privacy: Privacy
    let testingChecklist: [String]
    let submissionChecklist: [String]
    let instructions: Instructions
    let support: Support
    let developer: Developer
    
    struct AppInfo: Codable {
        let name: String
        let version: String
        let tagline: String
        let bundleId: String
        let developerTeam: String
        
        private enum CodingKeys: String, CodingKey {
            case name, version, tagline
            case bundleId = "bundle_id"
            case developerTeam = "developer_team"
        }
    }
    
    struct URLs: Codable {
        let github: String
        let support: String
        let privacyPolicy: String
        let website: String
        let apiKeySignup: String
        
        private enum CodingKeys: String, CodingKey {
            case github, support, website
            case privacyPolicy = "privacy_policy"
            case apiKeySignup = "api_key_signup"
        }
    }
    
    struct AppStore: Codable {
        let category: String
        let ageRating: String
        let keywords: String
        let title: String
        let subtitle: String
        let description: String
        let whatsNew: String
        let promotionalText: String
        
        private enum CodingKeys: String, CodingKey {
            case category, keywords, title, subtitle, description
            case ageRating = "age_rating"
            case whatsNew = "whats_new"
            case promotionalText = "promotional_text"
        }
    }
    
    struct Screenshots: Codable {
        let requiredSizes: [String: [String]]
        let suggestions: [String]
        
        private enum CodingKeys: String, CodingKey {
            case requiredSizes = "required_sizes"
            case suggestions
        }
    }
    
    struct Privacy: Codable {
        let dataCollection: String
        let dataUsage: String
        let thirdPartyServices: [ThirdPartyService]
        
        private enum CodingKeys: String, CodingKey {
            case dataCollection = "data_collection"
            case dataUsage = "data_usage"
            case thirdPartyServices = "third_party_services"
        }
        
        struct ThirdPartyService: Codable {
            let name: String
            let purpose: String
            let dataShared: String
            
            private enum CodingKeys: String, CodingKey {
                case name, purpose
                case dataShared = "data_shared"
            }
        }
    }
    
    struct Instructions: Codable {
        let enableExtension: [Step]
        
        private enum CodingKeys: String, CodingKey {
            case enableExtension = "enable_extension"
        }
        
        struct Step: Codable {
            let step: Int
            let title: String
            let detail: String
        }
    }
    
    struct Support: Codable {
        let email: String
        let commonIssues: [Issue]
        
        private enum CodingKeys: String, CodingKey {
            case email
            case commonIssues = "common_issues"
        }
        
        struct Issue: Codable {
            let issue: String
            let solution: String
        }
    }
    
    struct Developer: Codable {
        let secretGesture: String
        let testApiKey: String
        
        private enum CodingKeys: String, CodingKey {
            case secretGesture = "secret_gesture"
            case testApiKey = "test_api_key"
        }
    }
    
    // Singleton instance
    static let shared: AppConfig = {
        guard let url = Bundle.main.url(forResource: "config", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let config = try? JSONDecoder().decode(AppConfig.self, from: data) else {
            fatalError("Failed to load config.json")
        }
        return config
    }()
}